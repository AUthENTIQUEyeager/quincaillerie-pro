import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireCompany } from "../middleware/auth";
import { asyncHandler, AppError } from "../middleware/errorHandler";
import { pushNotification } from "../lib/notify";
import { retryOnUniqueClash } from "../lib/retry";

// ---------------------------------------------------------------------------------------------
// Retours et échanges : un client rapporte des produits achetés (tout ou partie d'une vente).
// La valeur rendue est le prix réellement payé (rabais compris). Elle réduit d'abord la dette du
// client sur cette vente, puis sert à payer de nouveaux produits (échange), ou est rendue en argent,
// ou mise sur l'avoir du client. Les produits reviennent en stock, sauf ceux cochés « abîmé ».
// ---------------------------------------------------------------------------------------------
const router = Router();
router.use(requireAuth, requireCompany);

const r2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const EPS = 1e-6;

const saleInclude = {
  customer: true,
  items: { include: { product: { select: { id: true, name: true, unit: true } } } },
  returns: { orderBy: { createdAt: "desc" as const }, select: { id: true, number: true, total: true, createdAt: true } },
};

// Quantité qu'un client peut encore rapporter : ce qu'il a reçu, moins ce qu'il a déjà rapporté.
// (Un produit pas encore remis par le magasinier ne se « rapporte » pas : on annule la vente.)
function returnable(sale: { deliveryNumber: number | null }, it: { quantity: number; deliveredQty: number; returnedQty: number }) {
  const received = sale.deliveryNumber === null ? it.quantity : it.deliveredQty;
  return Math.max(round3(received - it.returnedQty), 0);
}
// Valeur d'une unité rapportée : prix payé sur la ligne, rabais sur le total réparti au prorata
function unitValue(sale: { subtotal: number; totalAmount: number }, it: { total: number; quantity: number }) {
  const ratio = sale.subtotal > 0.005 ? sale.totalAmount / sale.subtotal : 1;
  return it.quantity > 0 ? (it.total / it.quantity) * ratio : 0;
}
function withReturnInfo(sale: any) {
  return {
    ...sale,
    items: sale.items.map((it: any) => ({ ...it, returnable: returnable(sale, it), unitValue: r2(unitValue(sale, it)) })),
  };
}

// Recherche de la vente d'origine : n° de vente (V-2026-00012, ou 12) ou n° de bordereau
router.get(
  "/lookup",
  asyncHandler(async (req, res) => {
    const companyId = req.auth!.companyId!;
    const q = String(req.query.q ?? "").trim();
    if (!q) throw new AppError("Saisissez le n° de la vente ou du bordereau.", 400);
    const n = /^\d+$/.test(q) ? Number(q) : null;
    const or: any[] = [{ number: q.toUpperCase() }];
    if (n !== null) {
      or.push({ deliveryNumber: n });
      or.push({ number: { endsWith: `-${String(n).padStart(5, "0")}` } });
    }
    const sales = await prisma.sale.findMany({
      where: { companyId, type: "VENTE", status: "VALIDEE", OR: or },
      include: saleInclude,
      orderBy: { createdAt: "desc" },
      take: 5,
    });
    if (!sales.length) throw new AppError("Aucune vente trouvée avec ce numéro.", 404);
    res.json(sales.map(withReturnInfo));
  })
);

// Bons d'échange pas encore utilisés (valeur restante)
router.get(
  "/open",
  asyncHandler(async (req, res) => {
    const list = await prisma.saleReturn.findMany({
      where: { companyId: req.auth!.companyId!, remaining: { gt: 0.005 } },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { sale: { select: { number: true, deliveryNumber: true, customer: { select: { id: true, name: true } } } } },
    });
    res.json(list);
  })
);

// Historique (comptabilité)
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { from, to } = req.query as Record<string, string>;
    const where: any = { companyId: req.auth!.companyId! };
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lt = new Date(to);
    }
    const list = await prisma.saleReturn.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { items: true, sale: { select: { number: true, deliveryNumber: true, customer: { select: { name: true } } } } },
    });
    res.json(list);
  })
);

const createSchema = z.object({
  saleId: z.string(),
  items: z
    .array(z.object({ saleItemId: z.string(), quantity: z.number().positive(), damaged: z.boolean().default(false) }))
    .min(1)
    .max(100),
  note: z.string().trim().max(300).optional().nullable(),
});

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    const companyId = req.auth!.companyId!;
    const sale = await prisma.sale.findFirst({ where: { id: data.saleId, companyId }, include: { items: { include: { product: true } }, customer: true } });
    if (!sale || sale.type !== "VENTE") throw new AppError("Vente introuvable.", 404);
    if (sale.status !== "VALIDEE") throw new AppError("Cette vente a été annulée : rien à rapporter.", 400);

    const lines = data.items.map((r) => {
      const it = sale.items.find((x) => x.id === r.saleItemId);
      if (!it) throw new AppError("Article introuvable sur cette vente.", 400);
      if (it.pieceLength != null && !Number.isInteger(r.quantity)) throw new AppError(`"${it.product.name}" : nombre de feuilles entier.`, 400);
      if (r.quantity > returnable(sale, it) + EPS) {
        throw new AppError(`"${it.product.name}" : on ne peut rapporter que ${returnable(sale, it)} (ce que le client a reçu et pas encore rapporté).`, 400);
      }
      const value = unitValue(sale, it);
      return { it, quantity: r.quantity, damaged: r.damaged, baseQty: round3(r.quantity * it.unitFactor), unitValue: r2(value), total: r2(value * r.quantity) };
    });
    if (new Set(lines.map((l) => l.it.id)).size !== lines.length) throw new AppError("Un article apparaît deux fois.", 400);
    const total = r2(lines.reduce((s, l) => s + l.total, 0));
    const me = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });

    const created = await retryOnUniqueClash(() =>
      prisma.$transaction(async (tx) => {
        const count = await tx.saleReturn.count({ where: { companyId } });
        const number = `R-${new Date().getFullYear()}-${String(count + 1).padStart(5, "0")}`;

        // Dette : la valeur rapportée réduit d'abord ce que le client doit encore sur cette vente
        let debtReduced = 0;
        if (sale.customerId) {
          const before = await tx.saleReturn.aggregate({ where: { saleId: sale.id }, _sum: { debtReduced: true } });
          const owedOnSale = Math.max(sale.totalAmount - sale.paidAmount - (before._sum.debtReduced ?? 0), 0);
          const cust = await tx.customer.findUniqueOrThrow({ where: { id: sale.customerId }, select: { balance: true } });
          debtReduced = r2(Math.max(Math.min(total, owedOnSale, cust.balance), 0));
          if (debtReduced > 0) await tx.customer.update({ where: { id: sale.customerId }, data: { balance: { decrement: debtReduced } } });
        }

        for (const l of lines) {
          // Verrou : jamais plus que ce qui reste rapportable (deux retours au même instant)
          const max = round3((sale.deliveryNumber === null ? l.it.quantity : l.it.deliveredQty) - l.quantity) + EPS;
          const ok = await tx.saleItem.updateMany({ where: { id: l.it.id, returnedQty: { lte: max } }, data: { returnedQty: { increment: l.quantity } } });
          if (ok.count !== 1) throw new AppError(`"${l.it.product.name}" a déjà été rapporté.`, 409);
          if (!l.damaged) {
            await tx.stock.upsert({
              where: { productId_storeId: { productId: l.it.productId, storeId: sale.storeId } },
              update: { quantity: { increment: l.baseQty } },
              create: { productId: l.it.productId, storeId: sale.storeId, quantity: l.baseQty },
            });
          }
          await tx.stockMovement.create({
            data: {
              productId: l.it.productId,
              storeId: sale.storeId,
              type: l.damaged ? "DOMMAGE" : "RETOUR",
              // Abîmé : rien ne revient en stock (mouvement à 0 pour garder la trace)
              quantity: l.damaged ? 0 : l.baseQty,
              reason: l.damaged ? `Rapporté abîmé par le client (${l.baseQty} ${l.it.product.unit}), non remis en stock` : "Rapporté par le client (retour / échange)",
              reference: number,
              userId: req.auth!.userId,
            },
          });
        }

        return tx.saleReturn.create({
          data: {
            companyId,
            saleId: sale.id,
            storeId: sale.storeId,
            customerId: sale.customerId,
            number,
            userId: req.auth!.userId,
            userName: me?.name ?? null,
            total,
            debtReduced,
            remaining: r2(total - debtReduced),
            note: data.note || null,
            settledAt: total - debtReduced <= 0.005 ? new Date() : null,
            items: {
              create: lines.map((l) => ({
                saleItemId: l.it.id,
                productId: l.it.productId,
                quantity: l.quantity,
                baseQty: l.baseQty,
                unitValue: l.unitValue,
                total: l.total,
                damaged: l.damaged,
              })),
            },
          },
          include: { items: true },
        });
      })
    );

    await pushNotification(companyId, "RETOUR", "Produits rapportés", `Retour ${created.number} sur la vente ${sale.number} : ${total}.`);
    res.status(201).json(created);
  })
);

// Règlement de la valeur restante : rendue en argent, ou mise sur l'avoir du client
const settleSchema = z.object({
  mode: z.enum(["REMBOURSEMENT", "AVOIR"]),
  method: z.enum(["ESPECES", "MOBILE_MONEY", "VIREMENT", "CARTE"]).default("ESPECES"),
  // Avoir : client de la vente d'origine, ou un autre client choisi par le caissier
  customerId: z.string().optional().nullable(),
});

router.post(
  "/:id/settle",
  asyncHandler(async (req, res) => {
    const data = settleSchema.parse(req.body);
    const companyId = req.auth!.companyId!;
    const ret = await prisma.saleReturn.findFirst({ where: { id: req.params.id, companyId }, include: { sale: { select: { number: true } } } });
    if (!ret) throw new AppError("Retour introuvable.", 404);
    const amount = r2(ret.remaining);
    if (amount <= 0.005) throw new AppError("Ce retour est déjà réglé.", 400);
    const customerId = data.mode === "AVOIR" ? data.customerId || ret.customerId : null;
    if (data.mode === "AVOIR") {
      if (!customerId) throw new AppError("Avoir : choisissez le client (ou rendez l'argent).", 400);
      const c = await prisma.customer.findFirst({ where: { id: customerId, companyId } });
      if (!c) throw new AppError("Client introuvable.", 404);
    }
    const me = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });

    const updated = await prisma.$transaction(async (tx) => {
      const lock = await tx.saleReturn.updateMany({
        where: { id: ret.id, remaining: { gte: amount - 0.005 } },
        data:
          data.mode === "REMBOURSEMENT"
            ? { remaining: 0, refunded: { increment: amount }, refundMethod: data.method, settledAt: new Date() }
            : { remaining: 0, toAvoir: { increment: amount }, customerId, settledAt: new Date() },
      });
      if (lock.count !== 1) throw new AppError("Ce retour vient d'être réglé.", 409);
      if (data.mode === "AVOIR" && customerId) {
        await tx.customer.update({ where: { id: customerId }, data: { credit: { increment: amount } } });
        await tx.customerDeposit.create({
          data: { companyId, customerId, type: "RETOUR", amount, note: `Retour ${ret.number} (vente ${ret.sale.number})`, userName: me?.name ?? null },
        });
      }
      return tx.saleReturn.findUniqueOrThrow({ where: { id: ret.id } });
    });
    res.json(updated);
  })
);

export default router;
