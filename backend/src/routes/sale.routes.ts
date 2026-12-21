import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma";
import { requireAuth, requireCompany, requireRole } from "../middleware/auth";
import { asyncHandler, AppError } from "../middleware/errorHandler";
import { pushNotification } from "../lib/notify";
import { generatePickupCode, hashPickupCode } from "../lib/pickupCode";
import { retryOnUniqueClash } from "../lib/retry";

const router = Router();
router.use(requireAuth, requireCompany);

function scope(req: any) {
  return req.auth.role === "SUPER_ADMIN" ? {} : { companyId: req.auth.companyId ?? undefined };
}

async function generateSaleNumber(companyId: string) {
  const count = await prisma.sale.count({ where: { companyId } });
  const year = new Date().getFullYear();
  return `V-${year}-${String(count + 1).padStart(5, "0")}`;
}

const saleItemSchema = z.object({
  productId: z.string(),
  quantity: z.number().positive(),
  // Unité de vente choisie : absente ou égale à l'unité de base = vente à l'unité de base.
  unit: z.string().optional().nullable(),
  // Tôles vendues à la longueur : longueur d'une feuille en mètres (quantity = nombre de feuilles,
  // unitPrice = prix d'UNE feuille = prix au mètre x longueur).
  pieceLength: z.number().positive().max(100).optional().nullable(),
  // Couleur demandée (tôles), facultative
  color: z.string().trim().max(40).optional().nullable(),
  unitPrice: z.number().min(0),
  discount: z.number().min(0).default(0),
});

// L'empreinte du code magasinier ne sort jamais de l'API (même hachée, pas besoin de l'exposer).
function stripSecrets<T extends { pickupCodeHash?: unknown }>(sale: T): Omit<T, "pickupCodeHash"> {
  const { pickupCodeHash: _omit, ...rest } = sale;
  return rest;
}

// Arrondi pour éviter les dérives du type 0,1 + 0,2 = 0,30000000000000004
const round3 = (n: number) => Math.round(n * 1000) / 1000;

// Prix minimum d'une ligne = prix revendeur (à défaut, prix de vente normal) pour l'unité vendue.
function minUnitPrice(product: any, isAlt: boolean, unitFactor: number, isLength = false): number {
  const base = product.resellerPrice ?? null;
  // Une feuille de tôle de L m vaut L fois le prix au mètre.
  if (isLength) return (base ?? product.sellingPrice) * unitFactor;
  if (!isAlt) return base ?? product.sellingPrice;
  // 2e unité : prix revendeur de la 2e unité s'il est saisi, sinon prix revendeur de base x équivalence
  if (product.altResellerPrice != null) return product.altResellerPrice;
  if (base !== null) return base * unitFactor;
  return product.altSellingPrice ?? product.sellingPrice * unitFactor;
}

// Seuls le patron et le gérant peuvent vendre sous le prix minimum ; un caissier a besoin de l'accord d'un
// d'eux (identifiants saisis sur la caisse). Freine les essais de mots de passe au hasard.
const approvalFails = new Map<string, { count: number; resetAt: number }>();
async function verifyPriceApproval(companyId: string, requesterId: string, approval?: { email: string; password: string }) {
  const refuse = (msg: string): never => {
    throw new AppError(msg, 403);
  };
  if (!approval) {
    return refuse("Prix en dessous du minimum autorisé : l'accord d'un gérant ou du propriétaire est nécessaire.");
  }
  const now = Date.now();
  const rec = approvalFails.get(requesterId);
  if (rec && rec.resetAt > now && rec.count >= 5) {
    throw new AppError("Trop d'essais d'autorisation. Patientez quelques minutes.", 429);
  }
  const approver = await prisma.user.findFirst({
    where: { email: approval.email.trim(), companyId, isActive: true, role: { in: ["PROPRIETAIRE", "GERANT"] } },
  });
  const ok = approver ? await bcrypt.compare(approval.password, approver.passwordHash) : false;
  if (!ok || !approver) {
    const cur = rec && rec.resetAt > now ? rec : { count: 0, resetAt: now + 10 * 60 * 1000 };
    cur.count += 1;
    approvalFails.set(requesterId, cur);
    return refuse("Autorisation refusée : identifiants du gérant ou du propriétaire incorrects.");
  }
  approvalFails.delete(requesterId);
  return approver;
}

const saleSchema = z.object({
  // Accord d'un gérant/propriétaire pour vendre sous le prix minimum (voir verifyPriceApproval)
  approval: z.object({ email: z.string().email(), password: z.string().min(1).max(200) }).optional(),
  storeId: z.string(),
  customerId: z.string().optional().nullable(),
  type: z.enum(["VENTE", "DEVIS", "BON_LIVRAISON"]).default("VENTE"),
  items: z.array(saleItemSchema).min(1),
  // Ajustement du total : positif = remise, négatif = majoration (total saisi au-dessus du prix normal)
  discount: z.number().finite().default(0),
  // Observation libre saisie à la caisse (imprimée sur le bordereau)
  note: z.string().trim().max(500).optional().nullable(),
  paidAmount: z.number().min(0).default(0),
  paymentMethod: z.enum(["ESPECES", "MOBILE_MONEY", "CARTE", "VIREMENT", "MIXTE"]).default("ESPECES"),
  // Paiement en plusieurs tranches (ex. espèces + mobile money). Prioritaire sur paidAmount/paymentMethod.
  payments: z
    .array(
      z.object({
        // AVOIR : payé avec l'argent déposé d'avance par le client
        // ECHANGE : payé avec la valeur de produits rapportés (voir returnId)
        method: z.enum(["ESPECES", "MOBILE_MONEY", "CARTE", "VIREMENT", "AVOIR", "ECHANGE"]),
        amount: z.number().positive(),
      })
    )
    .max(10)
    .optional(),
  // Échange : retour de produits dont la valeur paie (une partie de) cette vente
  returnId: z.string().optional().nullable(),
});

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { storeId, from, to, status } = req.query as Record<string, string>;
    const where: any = { ...scope(req) };
    if (storeId) where.storeId = storeId;
    if (status) where.status = status;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }
    const sales = await prisma.sale.findMany({
      where,
      include: { customer: true, user: { select: { name: true } }, store: true, items: true, salePayments: true },
      orderBy: { createdAt: "desc" },
      take: 300,
    });
    res.json(sales.map(stripSecrets));
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findFirst({
      where: { id: req.params.id, ...scope(req) },
      include: { customer: true, user: { select: { name: true } }, store: true, items: { include: { product: true } }, payments: true, salePayments: true },
    });
    if (!sale) throw new AppError("Vente introuvable.", 404);
    res.json(stripSecrets(sale));
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = saleSchema.parse(req.body);
    const companyId = req.auth!.companyId!;
    const store = await prisma.store.findFirst({ where: { id: data.storeId, companyId } });
    if (!store) throw new AppError("Dépôt invalide.", 400);

    // Résout l'unité de chaque ligne côté serveur (le client ne décide jamais du facteur de conversion).
    const products = await prisma.product.findMany({
      where: { id: { in: [...new Set(data.items.map((i) => i.productId))] }, companyId },
    });
    const productById = new Map(products.map((p) => [p.id, p]));
    const items = data.items.map((it) => {
      const product = productById.get(it.productId);
      if (!product) throw new AppError("Produit introuvable.", 400);
      if (it.pieceLength != null) {
        if (!product.soldByLength) throw new AppError(`"${product.name}" ne se vend pas à la longueur.`, 400);
        if (!Number.isInteger(it.quantity)) throw new AppError(`"${product.name}" : le nombre de feuilles doit être entier.`, 400);
        const pieceLength = Math.round(it.pieceLength * 1000) / 1000; // au millimètre
        if (pieceLength <= 0) throw new AppError(`"${product.name}" : longueur de feuille invalide.`, 400);
        return { ...it, unit: "feuille", unitFactor: pieceLength, pieceLength, baseQty: round3(it.quantity * pieceLength), normalUnitPrice: product.sellingPrice * pieceLength };
      }
      const wantsAlt = !!it.unit && !!product.altUnit && it.unit === product.altUnit;
      if (it.unit && it.unit !== product.unit && !wantsAlt) {
        throw new AppError(`Unité "${it.unit}" inconnue pour "${product.name}".`, 400);
      }
      const unitFactor = wantsAlt ? product.altUnitFactor ?? 1 : 1;
      if (!product.allowDecimal && !Number.isInteger(it.quantity)) {
        throw new AppError(`"${product.name}" se vend en quantités entières.`, 400);
      }
      // Prix de vente normal de l'unité vendue (sert à mesurer le rabais de tarif)
      const normalUnitPrice = wantsAlt ? product.altSellingPrice ?? product.sellingPrice * unitFactor : product.sellingPrice;
      return { ...it, unit: wantsAlt ? product.altUnit! : null, unitFactor, pieceLength: null, baseQty: round3(it.quantity * unitFactor), normalUnitPrice };
    });

    // Rabais par ligne : jamais plus que le montant de la ligne.
    for (const it of items) {
      if (it.discount > it.quantity * it.unitPrice + 0.01) {
        throw new AppError(`Rabais trop élevé sur "${productById.get(it.productId)?.name ?? "un produit"}" : il dépasse le montant de la ligne.`, 400);
      }
    }
    const subtotal = items.reduce((sum, it) => sum + it.quantity * it.unitPrice - it.discount, 0);
    const totalAmount = Math.max(subtotal - data.discount, 0);

    // Prix minimum : somme des prix revendeur (à défaut prix de vente) de toutes les lignes.
    // En dessous, seul un gérant/propriétaire peut valider (ou un caissier avec leur accord).
    const minimumTotal = items.reduce((sum, it) => sum + it.quantity * minUnitPrice(productById.get(it.productId), !!it.unit, it.unitFactor, it.pieceLength != null), 0);
    let approvedBy: string | null = null;
    // Qui a autorisé une vente sous le minimum (gardé sur la vente pour la comptabilité)
    let priceApprovedBy: string | null = null;
    if (totalAmount < minimumTotal - 0.01) {
      if (!["PROPRIETAIRE", "GERANT", "SUPER_ADMIN"].includes(req.auth!.role)) {
        const approver = await verifyPriceApproval(companyId, req.auth!.userId, data.approval);
        approvedBy = approver.name;
        priceApprovedBy = approver.name;
      } else {
        const me = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
        priceApprovedBy = me?.name ?? null;
      }
    }

    // Tranches de paiement : nouveau format (payments[]) ou ancien format (un seul montant + un seul mode)
    const isSale = data.type === "VENTE";
    const paymentLines: { method: string; amount: number }[] = !isSale
      ? []
      : data.payments?.length
      ? data.payments
      : data.paidAmount > 0
      ? [{ method: data.paymentMethod, amount: data.paidAmount }]
      : [];
    const paidAmount = isSale ? paymentLines.reduce((sum, p) => sum + p.amount, 0) : data.paidAmount;
    if (isSale && paidAmount > totalAmount + 0.0001) {
      throw new AppError("Le total des paiements dépasse le montant de la vente.", 400);
    }

    // Dette : un client identifié (nom + téléphone) est obligatoire. (Un rabais ne l'exige pas.)
    const isDebt = isSale && totalAmount - paidAmount > 0.005;
    if (isDebt) {
      const why = "Vente à crédit";
      if (!data.customerId) {
        throw new AppError(`${why} : le nom et le numéro de téléphone du client sont obligatoires.`, 400);
      }
      const known = await prisma.customer.findFirst({ where: { id: data.customerId, companyId } });
      if (!known) throw new AppError("Client introuvable.", 404);
      if (!known.name.trim() || !known.phone?.trim()) {
        throw new AppError(`${why} : le client doit avoir un nom et un numéro de téléphone.`, 400);
      }
    }
    // Paiement avec l'avoir : client obligatoire, et jamais plus que son avoir (revérifié dans la transaction)
    const avoirAmount = Math.round(paymentLines.filter((p) => p.method === "AVOIR").reduce((s, p) => s + p.amount, 0) * 100) / 100;
    if (avoirAmount > 0) {
      if (!data.customerId) throw new AppError("Paiement par avoir : choisissez le client.", 400);
      const owner = await prisma.customer.findFirst({ where: { id: data.customerId, companyId } });
      if (!owner) throw new AppError("Client introuvable.", 404);
      if (owner.credit < avoirAmount - 0.005) throw new AppError("Le paiement par avoir dépasse l'avoir du client.", 400);
    }
    // Échange : jamais plus que la valeur restante du retour (revérifié dans la transaction)
    const exchangeAmount = Math.round(paymentLines.filter((p) => p.method === "ECHANGE").reduce((s, p) => s + p.amount, 0) * 100) / 100;
    if (exchangeAmount > 0) {
      if (!data.returnId) throw new AppError("Échange : retour de produits manquant.", 400);
      const ret = await prisma.saleReturn.findFirst({ where: { id: data.returnId, companyId } });
      if (!ret) throw new AppError("Retour de produits introuvable.", 404);
      if (ret.remaining < exchangeAmount - 0.005) throw new AppError("L'échange dépasse la valeur des produits rapportés.", 400);
    }
    const distinctMethods = [...new Set(paymentLines.map((p) => p.method))];
    const paymentMethod = distinctMethods.length > 1 ? "MIXTE" : distinctMethods[0] ?? data.paymentMethod;

    // Reçu magasinier : code secret généré ici, renvoyé UNE SEULE FOIS au caissier pour impression.
    // Seule son empreinte est enregistrée (voir lib/pickupCode.ts).
    const pickupCode = isSale ? generatePickupCode() : null;

    let negativeProducts: string[] = [];

    const sale = await retryOnUniqueClash(() => prisma.$transaction(async (tx) => {
      // Vente sans stock suffisant autorisée (la quincaillerie va vite : une entrée peut ne pas être encore saisie).
      // Le stock devient négatif et sera compensé automatiquement par la prochaine entrée.
      negativeProducts = [];

      const number = await generateSaleNumber(companyId);

      // N° du bordereau de livraison : séquentiel par entreprise (le premier est le n° 1).
      // L'incrément se fait en base : deux ventes simultanées ne peuvent pas recevoir le même numéro.
      let deliveryNumber: number | null = null;
      if (isSale) {
        const counter = await tx.company.update({
          where: { id: companyId },
          data: { deliveryCounter: { increment: 1 } },
          select: { deliveryCounter: true },
        });
        deliveryNumber = counter.deliveryCounter;
      }
      const created = await tx.sale.create({
        data: {
          companyId,
          storeId: data.storeId,
          customerId: data.customerId || null,
          userId: req.auth!.userId,
          number,
          type: data.type,
          subtotal,
          discount: data.discount,
          totalAmount,
          paidAmount,
          paymentMethod,
          deliveryNumber,
          pickupCodeHash: pickupCode ? hashPickupCode(pickupCode) : null,
          deliveryStatus: isSale ? "EN_ATTENTE" : "NON_APPLICABLE",
          priceApprovedBy,
          note: data.note || null,
          items: {
            create: items.map((it) => ({
              productId: it.productId,
              quantity: it.quantity,
              unit: it.unit,
              unitFactor: it.unitFactor,
              pieceLength: it.pieceLength,
              color: it.color || null,
              unitPrice: it.unitPrice,
              discount: it.discount,
              priceDiscount: Math.max(0, Math.round((it.normalUnitPrice - it.unitPrice) * it.quantity * 100) / 100),
              total: it.quantity * it.unitPrice - it.discount,
            })),
          },
        },
        include: { items: true },
      });

      if (data.type === "VENTE") {
        for (const item of items) {
          // upsert : un produit qui n'a encore jamais eu de ligne de stock dans ce dépôt peut quand même être vendu.
          const st = await tx.stock.upsert({
            where: { productId_storeId: { productId: item.productId, storeId: data.storeId } },
            // Le stock disponible baisse tout de suite (plus vendable) mais le produit est seulement
            // « réservé » : il ne quitte le magasin qu'à la remise validée par le magasinier.
            update: { quantity: { decrement: item.baseQty }, reserved: { increment: item.baseQty } },
            create: { productId: item.productId, storeId: data.storeId, quantity: -item.baseQty, reserved: item.baseQty },
          });
          const negative = st.quantity < -1e-9;
          if (negative) negativeProducts.push(productById.get(item.productId)?.name ?? item.productId);
          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              storeId: data.storeId,
              type: "VENTE",
              quantity: -item.baseQty,
              reason: negative
                ? "Vendu sans stock suffisant : stock négatif, compensé par la prochaine entrée"
                : "Réservé pour le client jusqu'à la remise au magasin",
              reference: created.number,
              userId: req.auth!.userId,
            },
          });
        }

        // Détail des paiements par mode (avec ou sans client enregistré)
        if (paymentLines.length) {
          await tx.salePayment.createMany({
            data: paymentLines.map((p) => ({
              companyId,
              saleId: created.id,
              method: p.method,
              amount: p.amount,
              returnId: p.method === "ECHANGE" ? data.returnId : null,
            })),
          });
        }

        if (exchangeAmount > 0 && data.returnId) {
          const ok = await tx.saleReturn.updateMany({
            where: { id: data.returnId, companyId, remaining: { gte: exchangeAmount - 0.005 } },
            data: { remaining: { decrement: exchangeAmount }, usedInSales: { increment: exchangeAmount } },
          });
          if (ok.count !== 1) throw new AppError("L'échange dépasse la valeur des produits rapportés.", 400);
        }

        if (avoirAmount > 0 && data.customerId) {
          const ok = await tx.customer.updateMany({
            where: { id: data.customerId, credit: { gte: avoirAmount - 0.005 } },
            data: { credit: { decrement: avoirAmount } },
          });
          if (ok.count !== 1) throw new AppError("Le paiement par avoir dépasse l'avoir du client.", 400);
          const me = await tx.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
          await tx.customerDeposit.create({
            data: { companyId, customerId: data.customerId, type: "UTILISATION", amount: avoirAmount, saleId: created.id, userName: me?.name ?? null },
          });
        }

        if (data.customerId && paidAmount < totalAmount) {
          await tx.customer.update({ where: { id: data.customerId }, data: { balance: { increment: totalAmount - paidAmount } } });
        }
        if (data.customerId) {
          for (const p of paymentLines) {
            await tx.customerPayment.create({ data: { customerId: data.customerId, saleId: created.id, amount: p.amount, method: p.method } });
          }
        }
      }

      return tx.sale.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          items: { include: { product: true } },
          salePayments: true,
          customer: true,
          store: true,
          user: { select: { name: true } },
        },
      });
    }));

    if (data.type === "VENTE") {
      await pushNotification(companyId, "NOUVELLE_VENTE", "Nouvelle vente", `Vente ${sale.number} enregistrée pour un total de ${totalAmount}.`);
    }

    if (approvedBy && data.type !== "DEVIS") {
      await pushNotification(companyId, "PRIX_MINIMUM", "Vente sous le prix minimum", `Vente ${sale.number} (total ${totalAmount}, minimum ${minimumTotal}) autorisée par ${approvedBy}.`);
    }
    if (negativeProducts.length) {
      const names = [...new Set(negativeProducts)].join(", ");
      await pushNotification(companyId, "STOCK_NEGATIF", "Stock négatif", `Vente ${sale.number} : stock insuffisant pour ${names}. Pensez à saisir l'entrée correspondante.`);
    }

    // Le code secret n'est renvoyé qu'à cet instant (il sert à imprimer le reçu magasinier).
    const publicSale = stripSecrets(sale);
    res.status(201).json(pickupCode ? { ...publicSale, pickupCode } : publicSale);
  })
);

// Annulation d'une vente (remet le stock)
router.post(
  "/:id/cancel",
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findFirst({ where: { id: req.params.id, ...scope(req) }, include: { items: true, salePayments: true } });
    if (!sale) throw new AppError("Vente introuvable.", 404);
    // Un devis n'a jamais touché au stock : l'« annuler » ferait remonter le stock à tort.
    if (sale.type !== "VENTE") throw new AppError("Seules les ventes peuvent être annulées.", 400);
    if (sale.status !== "VALIDEE") throw new AppError("Cette vente ne peut plus être annulée.", 400);
    if (sale.items.some((it) => it.returnedQty > 0)) {
      throw new AppError("Des produits de cette vente ont déjà été rapportés : elle ne peut plus être annulée.", 400);
    }

    // Ventes faites avec le bordereau : le stock est « réservé » tant que rien n'a été remis.
    // Les ventes plus anciennes (sans n° de bordereau) n'ont pas de réservation.
    const usesReservation = sale.deliveryNumber !== null;
    if (usesReservation && sale.deliveryStatus !== "EN_ATTENTE") {
      throw new AppError("Des produits ont déjà été remis au client : cette vente ne peut plus être annulée.", 400);
    }

    await prisma.$transaction(async (tx) => {
      // Annulation atomique : protège d'une double annulation et d'une remise au même instant.
      const lockWhere: any = { id: sale.id, status: "VALIDEE" };
      const lockData: any = { status: "ANNULEE" };
      if (usesReservation) {
        lockWhere.deliveryStatus = "EN_ATTENTE";
        lockData.deliveryStatus = "NON_APPLICABLE"; // le reçu magasinier n'est plus utilisable
      }
      const lock = await tx.sale.updateMany({ where: lockWhere, data: lockData });
      if (lock.count !== 1) throw new AppError("Cette vente ne peut plus être annulée.", 400);

      for (const item of sale.items) {
        const baseQty = round3(item.quantity * item.unitFactor);
        const stockData: any = { quantity: { increment: baseQty } };
        if (usesReservation) stockData.reserved = { decrement: baseQty };
        await tx.stock.update({
          where: { productId_storeId: { productId: item.productId, storeId: sale.storeId } },
          data: stockData,
        });
        await tx.stockMovement.create({
          data: { productId: item.productId, storeId: sale.storeId, type: "RETOUR", quantity: baseQty, reference: sale.number, userId: req.auth!.userId },
        });
      }
      // Vente payée par un échange : la valeur des produits rapportés redevient disponible
      for (const p of sale.salePayments) {
        if (p.method === "ECHANGE" && p.returnId) {
          await tx.saleReturn.update({ where: { id: p.returnId }, data: { remaining: { increment: p.amount }, usedInSales: { decrement: p.amount } } });
        }
      }
      if (sale.customerId) {
        await tx.customer.update({ where: { id: sale.customerId }, data: { balance: { decrement: Math.max(sale.totalAmount - sale.paidAmount, 0) } } });
        // La part payée avec l'avoir revient sur l'avoir du client
        const avoir = sale.salePayments.filter((p) => p.method === "AVOIR").reduce((s, p) => s + p.amount, 0);
        if (avoir > 0.005) {
          await tx.customer.update({ where: { id: sale.customerId }, data: { credit: { increment: avoir } } });
          await tx.customerDeposit.create({
            data: { companyId: sale.companyId, customerId: sale.customerId, type: "ANNULATION", amount: avoir, saleId: sale.id, note: `Vente ${sale.number} annulée` },
          });
        }
      }
    });

    await pushNotification(sale.companyId, "RETOUR", "Vente annulée", `La vente ${sale.number} a été annulée et le stock restitué.`);
    res.json({ ok: true });
  })
);

// Nouveau reçu magasinier. Le code secret n'étant jamais stocké, on ne peut pas le réafficher :
// on en génère un nouveau, et l'ancien reçu devient immédiatement inutilisable.
router.post(
  "/:id/pickup-code",
  requireRole("PROPRIETAIRE", "GERANT", "CAISSIER"),
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findFirst({ where: { id: req.params.id, ...scope(req) } });
    if (!sale) throw new AppError("Vente introuvable.", 404);
    if (sale.type !== "VENTE" || sale.status !== "VALIDEE") {
      throw new AppError("Cette vente n'a pas de reçu magasinier utilisable.", 400);
    }
    if (sale.deliveryNumber === null) {
      throw new AppError("Cette vente date d'avant le reçu magasinier.", 400);
    }
    if (sale.deliveryStatus === "SERVIE") {
      throw new AppError("Tous les produits de cette vente ont déjà été remis.", 400);
    }

    const pickupCode = generatePickupCode();
    const updated = await prisma.sale.updateMany({
      where: { id: sale.id, status: "VALIDEE", deliveryStatus: { in: ["EN_ATTENTE", "PARTIELLE"] } },
      data: { pickupCodeHash: hashPickupCode(pickupCode) },
    });
    if (updated.count !== 1) throw new AppError("Cette vente ne peut plus recevoir de nouveau reçu.", 409);

    res.json({ pickupCode, deliveryNumber: sale.deliveryNumber });
  })
);

export default router;
