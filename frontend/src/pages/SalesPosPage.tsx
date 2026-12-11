import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Search, Plus, Minus, Trash2, ShoppingCart, User, UserPlus, Printer, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDeliveryNumber, formatQty, itemQtyText, paymentLabel } from "@/lib/utils";
import { PaperSizeSelect } from "@/components/common/PaperSizeSelect";
import { printDeliveryNote, printPickupSlip, printSaleBundle, printSaleDocument } from "@/lib/printDocument";
import toast from "react-hot-toast";
import type { Product, Store, Customer, Sale, Company } from "@/types";

// Les 3 tarifs disponibles à la vente, définis sur la fiche produit.
type PriceTier = "VENTE" | "GROSSISTE" | "REVENDEUR" | "PROMOTIONNEL";

interface PaymentLine {
  key: string;
  method: string;
  amount: string;
}

const PAYMENT_METHODS = ["ESPECES", "MOBILE_MONEY", "VIREMENT", "CARTE"] as const;

interface CartLine {
  key: string;
  product: Product;
  unit: string | null; // null = unité de base du produit, sinon la 2e unité (tonne, paquet...)
  qty: string; // texte saisi (permet de taper 2,5) ; nombre de feuilles pour une tôle
  // Tôles vendues à la longueur : longueur d'une feuille en m (texte saisi). null = ligne normale.
  // Dans ce cas unitPrice est le prix AU MÈTRE.
  length: string | null;
  unitPrice: number;
  // Rabais sur la ligne : texte saisi, en montant ou en % du montant de la ligne
  discText: string;
  discPct: boolean;
  priceTier: PriceTier;
}

// Retourne le prix correspondant au tarif choisi ; si ce tarif n'est pas
// renseigné sur la fiche produit, revient automatiquement au prix officiel.
function priceForTier(product: Product, tier: PriceTier, alt = false): number {
  // 2e unité (tonne, paquet...) : ses propres tarifs, sinon son prix de vente
  if (alt) {
    if (tier === "GROSSISTE") return product.altWholesalePrice ?? altPrice(product);
    if (tier === "REVENDEUR") return product.altResellerPrice ?? altPrice(product);
    return altPrice(product);
  }
  if (tier === "GROSSISTE") return product.wholesalePrice ?? product.sellingPrice;
  if (tier === "REVENDEUR") return product.resellerPrice ?? product.sellingPrice;
  if (tier === "PROMOTIONNEL") return product.promoPrice ?? product.sellingPrice;
  return product.sellingPrice;
}

// Prix d'une unité alternative : prix saisi sur la fiche produit, sinon prix de base x équivalence.
function altPrice(product: Product): number {
  return product.altSellingPrice ?? product.sellingPrice * (product.altUnitFactor ?? 1);
}
const round3 = (n: number) => Math.round(n * 1000) / 1000;
// Quantité saisie (0 si invalide)
function qtyOf(l: CartLine): number {
  const n = Number(l.qty.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// Longueur d'une feuille saisie (0 si invalide)
function lengthOf(l: CartLine): number {
  if (l.length === null) return 0;
  const n = Number(l.length.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// Mètres vendus sur une ligne de tôle (feuilles x longueur)
function metersOf(l: CartLine): number {
  return round3(qtyOf(l) * lengthOf(l));
}
// Prix de vente normal de l'unité vendue (prix au mètre pour une tôle)
function normalUnitPrice(l: CartLine): number {
  if (l.length !== null) return l.product.sellingPrice;
  return l.unit ? altPrice(l.product) : l.product.sellingPrice;
}
// Montant d'une ligne au prix de vente normal
function lineNormal(l: CartLine): number {
  return (l.length !== null ? metersOf(l) : qtyOf(l)) * normalUnitPrice(l);
}
// Montant d'une ligne au prix choisi, avant rabais
function lineGross(l: CartLine): number {
  return (l.length !== null ? metersOf(l) : qtyOf(l)) * l.unitPrice;
}
// Valeur saisie du rabais (NaN si invalide, 0 si vide)
function discInput(l: CartLine): number {
  const t = l.discText.trim();
  if (t === "") return 0;
  const n = Number(t.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
// Rabais en montant (0 si invalide), jamais plus que la ligne
function lineDiscount(l: CartLine): number {
  const v = discInput(l);
  if (!Number.isFinite(v)) return 0;
  const gross = lineGross(l);
  const amount = l.discPct ? (gross * v) / 100 : v;
  return Math.round(Math.min(amount, gross) * 100) / 100;
}
function discError(l: CartLine): string | null {
  const v = discInput(l);
  if (!Number.isFinite(v)) return "Rabais invalide";
  if (l.discPct ? v > 100 : v > lineGross(l) + 0.001) return "Le rabais dépasse le montant de la ligne";
  return null;
}
// Montant d'une ligne, rabais déduit
function lineAmount(l: CartLine): number {
  return lineGross(l) - lineDiscount(l);
}
// Quantité retirée du stock, en unité de base
function baseQtyOf(l: CartLine): number {
  if (l.length !== null) return metersOf(l);
  return round3(qtyOf(l) * (l.unit ? l.product.altUnitFactor ?? 1 : 1));
}
// Prix minimum d'une ligne : prix revendeur (à défaut prix de vente normal) pour l'unité vendue.
function minLineTotal(l: CartLine): number {
  const p = l.product;
  if (l.length !== null) return metersOf(l) * (p.resellerPrice ?? p.sellingPrice);
  const factor = p.altUnitFactor ?? 1;
  const unitMin = l.unit
    ? p.altResellerPrice != null
      ? p.altResellerPrice
      : p.resellerPrice != null
      ? p.resellerPrice * factor
      : altPrice(p)
    : p.resellerPrice ?? p.sellingPrice;
  return qtyOf(l) * unitMin;
}
function qtyError(l: CartLine): string | null {
  const q = qtyOf(l);
  if (q <= 0) return "Quantité invalide";
  if (l.length !== null) {
    if (!Number.isInteger(q)) return "Nombre de feuilles entier uniquement";
    if (lengthOf(l) <= 0) return "Saisissez la longueur d'une feuille";
    if (lengthOf(l) > 100) return "Longueur trop grande (100 m max)";
    return null;
  }
  if (!l.product.allowDecimal && !Number.isInteger(q)) return "Quantité entière uniquement";
  return null;
}

export default function SalesPosPage() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const queryClient = useQueryClient();

  const { data: products } = useQuery({ queryKey: ["products"], queryFn: async () => (await api.get<Product[]>("/products")).data });
  const { data: stores } = useQuery({ queryKey: ["stores"], queryFn: async () => (await api.get<Store[]>("/stores")).data });
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: async () => (await api.get<Customer[]>("/customers")).data });
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });

  const [search, setSearch] = useState("");
  const [storeId, setStoreId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  // Paiement en plusieurs tranches : une ligne par mode (espèces, mobile money, virement...)
  const newPaymentLine = (): PaymentLine => ({ key: Math.random().toString(36).slice(2), method: "ESPECES", amount: "" });
  const [payments, setPayments] = useState<PaymentLine[]>(() => [newPaymentLine()]);
  const [saleType, setSaleType] = useState<"VENTE" | "DEVIS">("VENTE");
  // Mode de règlement : tout payé, paiement partiel ou rien payé (dettes).
  const [payMode, setPayMode] = useState<"FULL" | "PARTIAL" | "NONE">("FULL");
  // Identité du débiteur quand aucun client n'est sélectionné (créé à la validation)
  const [debtName, setDebtName] = useState("");
  const [debtPhone, setDebtPhone] = useState("");
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  // Accord d'un gérant/propriétaire pour vendre sous le prix minimum
  const role = useAuthStore((s) => s.user?.role);
  const [approvalOpen, setApprovalOpen] = useState(false);
  // Création rapide d'un client depuis la vente
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const createCustomer = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<Customer>("/customers", {
        name: newCustName.trim(),
        ...(newCustPhone.trim() ? { phone: newCustPhone.trim() } : {}),
      });
      return data;
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      setCustomerId(created.id);
      setDebtName("");
      setDebtPhone("");
      setNewCustOpen(false);
      setNewCustName("");
      setNewCustPhone("");
      toast.success(`Client « ${created.name} » ajouté et sélectionné`);
    },
  });
  const [approvalEmail, setApprovalEmail] = useState("");
  const [approvalPassword, setApprovalPassword] = useState("");

  const effectiveStoreId = storeId || stores?.[0]?.id || "";

  const filteredProducts = useMemo(() => {
    if (!products) return [];
    const q = search.trim().toLowerCase();
    const base = q
      ? products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode?.toLowerCase().includes(q))
      : products;
    // Produits avec le plus de stock disponible en premier.
    const sorted = [...base].sort((a, b) => (b.totalStock ?? 0) - (a.totalStock ?? 0));
    return sorted.slice(0, 30);
  }, [products, search]);

  function addToCart(product: Product) {
    setCart((prev) => {
      // Tôle : chaque ajout crée une nouvelle ligne (une longueur par ligne : 7 x 10 m, 8 x 4,5 m...)
      if (product.soldByLength) {
        return [
          ...prev,
          { key: Math.random().toString(36).slice(2), product, unit: null, qty: "1", length: "", unitPrice: product.sellingPrice, discText: "", discPct: false, priceTier: "VENTE" },
        ];
      }
      // Même produit, même unité : on augmente la quantité de la ligne existante
      const existing = prev.find((l) => l.product.id === product.id && l.unit === null && l.length === null);
      if (existing) {
        return prev.map((l) => (l.key === existing.key ? { ...l, qty: String(round3(qtyOf(l) + 1)) } : l));
      }
      return [
        ...prev,
        { key: Math.random().toString(36).slice(2), product, unit: null, qty: "1", length: null, unitPrice: product.sellingPrice, discText: "", discPct: false, priceTier: "VENTE" },
      ];
    });
  }

  // Boutons + / - : ajoutent ou retirent 1 (jamais en dessous de 1 pour ne pas tomber à 0)
  function stepQty(key: string, delta: number) {
    setCart((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const next = round3(qtyOf(l) + delta);
        return next >= 1 || (delta > 0 && next > 0) ? { ...l, qty: String(next) } : l;
      })
    );
  }

  // Saisie directe de la quantité (accepte la virgule)
  function setQtyText(key: string, text: string) {
    if (!/^\d*[.,]?\d*$/.test(text)) return;
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, qty: text } : l)));
  }

  // Longueur d'une feuille de tôle (accepte la virgule)
  function setLengthText(key: string, text: string) {
    if (!/^\d*[.,]?\d*$/.test(text)) return;
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, length: text } : l)));
  }

  function setLineUnit(key: string, unit: string | null) {
    setCart((prev) =>
      prev.map((l) =>
        l.key !== key
          ? l
          : unit
          ? { ...l, unit, priceTier: "VENTE", unitPrice: priceForTier(l.product, "VENTE", true) }
          : { ...l, unit: null, priceTier: "VENTE", unitPrice: priceForTier(l.product, "VENTE") }
      )
    );
  }

  function setLineTier(key: string, tier: PriceTier) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, priceTier: tier, unitPrice: priceForTier(l.product, tier, l.unit !== null) } : l)));
  }

  // Rabais d'une ligne (montant ou %)
  function setDiscText(key: string, text: string) {
    if (!/^\d*[.,]?\d*$/.test(text)) return;
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, discText: text } : l)));
  }
  // Efface le rabais d'une ligne
  function clearDisc(key: string) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, discText: "", discPct: false } : l)));
  }
  function setDiscPct(key: string, pct: boolean) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, discPct: pct } : l)));
  }

  function removeLine(key: string) {
    setCart((prev) => prev.filter((l) => l.key !== key));
  }

  // Stock demandé par produit (en unité de base) comparé au stock disponible
  const stockDemand = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of cart) m.set(l.product.id, round3((m.get(l.product.id) ?? 0) + baseQtyOf(l)));
    return m;
  }, [cart]);
  const cartHasInvalidQty = cart.some((l) => qtyError(l) !== null || discError(l) !== null);

  const grossTotal = cart.reduce((sum, l) => sum + lineGross(l), 0);
  // Total au prix de vente normal : sert à calculer automatiquement le rabais accordé
  const normalTotal = cart.reduce((sum, l) => sum + lineNormal(l), 0);
  const lineDiscountTotal = cart.reduce((sum, l) => sum + lineDiscount(l), 0);
  const subtotal = grossTotal - lineDiscountTotal;
  // Total à facturer : par défaut le total au prix normal, mais la caissière peut le saisir directement
  // (plus haut sans limite, plus bas jusqu'au minimum = somme des prix revendeur).
  const [customTotal, setCustomTotal] = useState("");
  useEffect(() => setCustomTotal(""), [cart]);
  const customParsed = customTotal.trim() === "" ? null : Number(customTotal.replace(/\s/g, "").replace(",", "."));
  const customInvalid = customParsed !== null && (!Number.isFinite(customParsed) || customParsed < 0);
  const total = customParsed !== null && !customInvalid ? customParsed : subtotal;
  const adjustment = subtotal - total; // > 0 : remise ; < 0 : majoration
  const minimumTotal = cart.reduce((sum, l) => sum + minLineTotal(l), 0);
  const belowMinimum = cart.length > 0 && total < minimumTotal - 0.01;
  const canSellBelowMinimum = role === "PROPRIETAIRE" || role === "GERANT" || role === "SUPER_ADMIN";
  const needsApproval = belowMinimum && !canSellBelowMinimum;

  // Montants saisis. Une seule ligne laissée vide = le client paie le total (comportement habituel).
  const parsedAmounts = payments.map((p) => (p.amount.trim() === "" ? 0 : Number(p.amount.replace(",", "."))));
  const hasInvalidAmount = parsedAmounts.some((a) => !Number.isFinite(a) || a < 0);
  const singleBlank = payments.length === 1 && payments[0].amount.trim() === "";
  const paidSum =
    payMode === "NONE" ? 0 : payMode === "FULL" && singleBlank ? total : parsedAmounts.reduce((sum, a) => sum + (Number.isFinite(a) ? a : 0), 0);
  const remaining = total - paidSum;
  const overpaid = paidSum > total + 0.0001;

  // Dette (il reste quelque chose à payer) -> client identifié (nom + téléphone) obligatoire.
  const isDebt = saleType === "VENTE" && remaining > 0.0001;
  const needsIdentity = isDebt;
  const selectedCustomer = customers?.find((c) => c.id === customerId);
  const existingNeedsPhone = !!selectedCustomer && !selectedCustomer.phone?.trim();
  const debtIdentityMissing =
    needsIdentity && (customerId ? existingNeedsPhone && !debtPhone.trim() : !debtName.trim() || !debtPhone.trim());
  // « Paie une partie » : au moins un montant saisi, et moins que le total
  const partialInvalid = saleType === "VENTE" && payMode === "PARTIAL" && (paidSum <= 0 || remaining <= 0.0001);
  // « Paie tout » avec plusieurs modes : la somme doit couvrir le total
  const fullInvalid = saleType === "VENTE" && payMode === "FULL" && remaining > 0.0001;

  function updatePayment(key: string, patch: Partial<PaymentLine>) {
    setPayments((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }
  function removePayment(key: string) {
    setPayments((prev) => (prev.length > 1 ? prev.filter((p) => p.key !== key) : prev));
  }
  // Remplit une ligne avec ce qui reste à payer après les autres lignes
  function fillRemaining(key: string) {
    const others = payments.reduce((sum, p, i) => (p.key === key ? sum : sum + (Number.isFinite(parsedAmounts[i]) ? parsedAmounts[i] : 0)), 0);
    updatePayment(key, { amount: String(Math.max(total - others, 0)) });
  }

  const createSale = useMutation({
    mutationFn: async (approval?: { email: string; password: string }) => {
      if (cartHasInvalidQty) throw new Error("Une quantité ou un rabais est invalide (vérifiez les lignes en rouge).");
      if (saleType === "VENTE") {
        if (hasInvalidAmount) throw new Error("Un montant de paiement est invalide.");
        if (overpaid) throw new Error("Le total des paiements dépasse le montant de la vente.");
        if (fullInvalid) throw new Error("Le client paie tout : le total des paiements doit couvrir le montant de la vente.");
        if (partialInvalid) throw new Error("Saisissez le montant versé (inférieur au total).");
        if (debtIdentityMissing) throw new Error(`Dette : le nom et le numéro de téléphone du client sont obligatoires.`);
      }

      // Identification du client (dette) : client existant (téléphone complété si besoin) ou nouveau client
      let debtorId = customerId || null;
      if (needsIdentity) {
        if (debtorId) {
          if (existingNeedsPhone) await api.put(`/customers/${debtorId}`, { phone: debtPhone.trim() });
        } else {
          const { data: created } = await api.post<Customer>("/customers", { name: debtName.trim(), phone: debtPhone.trim() });
          debtorId = created.id;
          setCustomerId(created.id);
        }
        queryClient.invalidateQueries({ queryKey: ["customers"] });
      }

      const lines =
        saleType === "DEVIS" || payMode === "NONE"
          ? []
          : singleBlank
          ? total > 0
            ? [{ method: payments[0].method, amount: total }]
            : []
          : payments.map((p, i) => ({ method: p.method, amount: parsedAmounts[i] })).filter((p) => p.amount > 0);
      const payload = {
        storeId: effectiveStoreId,
        customerId: debtorId,
        type: saleType,
        items: cart.map((l) =>
          l.length !== null
            ? // Tôle : quantité = feuilles, prix envoyé = prix d'UNE feuille (prix au mètre x longueur)
              { productId: l.product.id, quantity: qtyOf(l), pieceLength: lengthOf(l), unitPrice: l.unitPrice * lengthOf(l), discount: lineDiscount(l) }
            : { productId: l.product.id, quantity: qtyOf(l), unit: l.unit, unitPrice: l.unitPrice, discount: lineDiscount(l) }
        ),
        discount: Math.round(adjustment * 100) / 100,
        paidAmount: lines.reduce((sum, l) => sum + l.amount, 0),
        payments: lines,
        ...(approval ? { approval } : {}),
      };
      const { data } = await api.post<Sale>("/sales", payload);
      return data;
    },
    onSuccess: async (sale) => {
      toast.success(saleType === "DEVIS" ? "Devis créé" : `Vente ${sale.number} enregistrée`);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["stock"] });
      queryClient.invalidateQueries({ queryKey: ["sales"] });
      setReceiptSale(sale);
      setApprovalOpen(false);
      setApprovalEmail("");
      setApprovalPassword("");
      setCart([]);
      setPayments([newPaymentLine()]);
      setCustomerId("");
      setPayMode("FULL");
      setDebtName("");
      setDebtPhone("");
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-debts"] });

      // Impression automatique : vente = bordereau client + reçu magasinier ; devis = proforma.
      // Si le navigateur bloque l'impression, les boutons de la fenêtre permettent de recommencer.
      try {
        const co = company ?? (await api.get<Company>("/settings")).data;
        if (sale.pickupCode) printSaleBundle(sale, co, sale.pickupCode);
        else if (sale.type === "DEVIS") printSaleDocument(sale, co);
      } catch {
        // l'erreur éventuelle est déjà affichée par l'intercepteur axios
      }
    },
    onError: (err: any) => {
      // Les erreurs venant du serveur sont déjà affichées par l'intercepteur axios
      if (!err?.response) toast.error(err?.message || "Une erreur est survenue.");
    },
  });

  if (!stores?.length) {
    return <EmptyState icon={ShoppingCart} title="Aucun dépôt configuré" description="Créez d'abord un dépôt dans le module Dépôts." />;
  }

  return (
    <div>
      <PageHeader title="Vente rapide" description="Encaissez vos clients en quelques clics" />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="mb-3 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Rechercher un produit, SKU, code-barres..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
            </div>
            <Select value={effectiveStoreId} onChange={(e) => setStoreId(e.target.value)} className="sm:w-52">
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {filteredProducts.map((p) => (
              <button
                key={p.id}
                onClick={() => addToCart(p)}
                className="flex flex-col items-start rounded-md border border-border bg-card p-3 text-left transition-colors hover:border-primary hover:bg-accent"
              >
                <span className="line-clamp-2 text-sm font-medium">{p.name}</span>
                <span className="mt-1 text-xs text-muted-foreground">{p.sku}</span>
                <span className="mt-2 font-display text-sm font-semibold text-primary">{formatCurrency(p.sellingPrice, currency)}</span>
                <Badge variant={(p.totalStock ?? 0) > p.minStock ? "secondary" : "warning"} className="mt-1.5">
                  {formatQty(p.totalStock ?? 0)} {p.unit}
                </Badge>
                {p.altUnit && <span className="mt-1 text-[11px] text-muted-foreground">Aussi en {p.altUnit}</span>}
                {p.soldByLength && <span className="mt-1 text-[11px] text-muted-foreground">Prix au mètre · vendu en feuilles</span>}
              </button>
            ))}
            {!filteredProducts.length && (
              <div className="col-span-full">
                <EmptyState icon={ShoppingCart} title="Aucun produit trouvé" />
              </div>
            )}
          </div>
        </div>

        <div>
          <Card className="sticky top-20">
            <CardContent className="pt-5">
              <div className="mb-3 flex items-center gap-2">
                <User className="h-4 w-4 text-muted-foreground" />
                <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Client comptant</option>
                  {customers?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={() => setNewCustOpen(true)} title="Nouveau client" aria-label="Nouveau client">
                  <UserPlus className="h-4 w-4" />
                </Button>
              </div>

              <div className="max-h-[360px] space-y-2 overflow-y-auto overflow-x-hidden scrollbar-thin">
                {cart.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">Panier vide</p>
                ) : (
                  cart.map((l) => {
                    const err = qtyError(l);
                    const unitLabel = l.length !== null ? "m" : l.unit ?? l.product.unit;
                    const overStock = (stockDemand.get(l.product.id) ?? 0) > (l.product.totalStock ?? 0) + 1e-9;
                    return (
                      <div key={l.key} className="space-y-1.5 rounded-md border border-border p-2">
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{l.product.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatCurrency(l.unitPrice, currency)} / {unitLabel}
                            </p>
                          </div>
                          <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => removeLine(l.key)}>
                            <Trash2 className="h-3 w-3 text-destructive" />
                          </Button>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button variant="outline" size="icon" className="h-7 w-7 shrink-0" onClick={() => stepQty(l.key, -1)} aria-label="Moins">
                            <Minus className="h-3 w-3" />
                          </Button>
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={l.qty}
                            onChange={(e) => setQtyText(l.key, e.target.value)}
                            onFocus={(e) => e.target.select()}
                            aria-label="Quantité"
                            className={"h-7 w-16 px-1 text-center text-sm tabular-nums " + (err ? "border-destructive" : "")}
                          />
                          <Button variant="outline" size="icon" className="h-7 w-7 shrink-0" onClick={() => stepQty(l.key, 1)} aria-label="Plus">
                            <Plus className="h-3 w-3" />
                          </Button>
                          {l.length !== null ? (
                            <span className="text-xs text-muted-foreground">{qtyOf(l) > 1 ? "feuilles" : "feuille"}</span>
                          ) : l.product.altUnit ? (
                            <Select value={l.unit ?? ""} onChange={(e) => setLineUnit(l.key, e.target.value || null)} className="h-7 min-w-0 flex-1 px-1.5 text-xs">
                              <option value="">{l.product.unit}</option>
                              <option value={l.product.altUnit}>
                                {l.product.altUnit} (= {formatQty(l.product.altUnitFactor ?? 1)} {l.product.unit})
                              </option>
                            </Select>
                          ) : (
                            <span className="text-xs text-muted-foreground">{l.product.unit}</span>
                          )}
                          <span className="ml-auto shrink-0 text-sm font-medium tabular-nums">{formatCurrency(lineAmount(l), currency)}</span>
                        </div>
                        {l.length !== null && (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>de</span>
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={l.length}
                              onChange={(e) => setLengthText(l.key, e.target.value)}
                              onFocus={(e) => e.target.select()}
                              placeholder="long."
                              aria-label="Longueur d'une feuille (m)"
                              autoFocus={l.length === ""}
                              className={"h-7 w-16 px-1 text-center text-sm tabular-nums " + (err ? "border-destructive" : "")}
                            />
                            <span>m</span>
                            {lengthOf(l) > 0 && <span className="ml-auto whitespace-nowrap font-medium text-foreground tabular-nums">= {formatQty(metersOf(l))} m</span>}
                          </div>
                        )}
                        {err && <p className="text-xs font-medium text-destructive">{err}</p>}
                        {!err && overStock && saleType === "VENTE" && (
                          <p className="text-xs font-medium text-warning">
                            Stock insuffisant : {formatQty(stockDemand.get(l.product.id) ?? 0)} {l.product.unit} demandés, {formatQty(l.product.totalStock ?? 0)} disponibles. La vente reste possible : le stock passera en négatif jusqu'à la prochaine entrée.
                          </p>
                        )}
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={l.priceTier}
                            onChange={(e) => setLineTier(l.key, e.target.value as PriceTier)}
                            className="h-6 min-w-0 flex-1 px-1.5 text-[11px]"
                          >
                            {l.unit === null ? (
                              <>
                                <option value="VENTE">Prix de vente</option>
                                <option value="GROSSISTE">Prix grossiste{l.product.wholesalePrice == null ? " (indispo → vente)" : ""}</option>
                                <option value="REVENDEUR">Prix revendeur{l.product.resellerPrice == null ? " (indispo → vente)" : ""}</option>
                                <option value="PROMOTIONNEL">Prix promotionnel{l.product.promoPrice == null ? " (indispo → vente)" : ""}</option>
                              </>
                            ) : (
                              <>
                                <option value="VENTE">Prix de vente</option>
                                <option value="GROSSISTE">Prix grossiste{l.product.altWholesalePrice == null ? " (indispo → vente)" : ""}</option>
                                <option value="REVENDEUR">Prix revendeur{l.product.altResellerPrice == null ? " (indispo → vente)" : ""}</option>
                              </>
                            )}
                          </Select>
                        </div>
                        {/* Champ rabais toujours visible sur chaque ligne */}
                        <div className="flex items-center gap-1.5 text-xs">
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={l.discText}
                            onChange={(e) => setDiscText(l.key, e.target.value)}
                            onFocus={(e) => e.target.select()}
                            placeholder="Rabais"
                            aria-label="Rabais sur la ligne"
                            className={"h-6 w-20 min-w-0 flex-1 px-1 text-right text-xs tabular-nums " + (discError(l) ? "border-destructive" : "")}
                          />
                          <div className="flex shrink-0 overflow-hidden rounded border border-border">
                            {([[false, currency === "XOF" || currency === "XAF" ? "FCFA" : currency], [true, "%"]] as const).map(([pct, label]) => (
                              <button
                                key={label}
                                type="button"
                                onClick={() => setDiscPct(l.key, pct)}
                                className={"px-1.5 py-0.5 text-[11px] font-medium " + (l.discPct === pct ? "bg-primary text-primary-foreground" : "hover:bg-secondary")}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          {l.discText.trim() !== "" && (
                            <Button type="button" variant="ghost" size="icon" className="ml-auto h-6 w-6 shrink-0" onClick={() => clearDisc(l.key)} aria-label="Effacer le rabais" title="Effacer le rabais">
                              <X className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                        {lineNormal(l) - lineAmount(l) > 0.005 && (
                          // Rabais calculé automatiquement : prix normal comparé au prix facturé
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Prix normal <span className="line-through">{formatCurrency(lineNormal(l), currency)}</span> · rabais{" "}
                            <span className="font-medium text-warning">−{formatCurrency(lineNormal(l) - lineAmount(l), currency)}</span>
                          </p>
                        )}
                        {discError(l) && <p className="text-xs font-medium text-destructive">{discError(l)}</p>}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="mt-4 space-y-2 border-t border-border pt-3">
                {normalTotal - subtotal > 0.005 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Rabais sur les produits</span>
                    <span className="font-medium tabular-nums text-warning">−{formatCurrency(normalTotal - subtotal, currency)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Sous-total</span>
                  <span className="font-medium tabular-nums">{formatCurrency(subtotal, currency)}</span>
                </div>
                {cart.length > 0 && (
                  <div className="rounded-md bg-secondary/50 p-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total au prix normal</span>
                      <span className="font-medium tabular-nums">{formatCurrency(normalTotal, currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Minimum à ne pas descendre en dessous (somme des prix revendeur)</span>
                      <span className="ml-2 shrink-0 font-semibold tabular-nums">{formatCurrency(minimumTotal, currency)}</span>
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 font-display text-base font-semibold">
                  <span>Total à facturer</span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={customTotal}
                    onChange={(e) => setCustomTotal(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    placeholder={String(subtotal)}
                    aria-label="Total à facturer"
                    className={"h-9 w-36 text-right tabular-nums " + (customInvalid ? "border-destructive" : belowMinimum ? "border-warning" : "")}
                    disabled={!cart.length}
                  />
                </div>
                {customInvalid && <p className="text-xs font-medium text-destructive">Montant invalide.</p>}
                {cart.length > 0 && !customInvalid && Math.abs(normalTotal - total) > 0.005 && (
                  // Comparaison automatique avec le prix normal, dès que le prix facturé change
                  <div className={"rounded-md p-2 text-sm font-medium " + (total < normalTotal ? "bg-warning/10 text-warning" : "bg-success/10 text-success")}>
                    <div className="flex flex-wrap justify-between gap-x-2">
                      <span>{total < normalTotal ? "Rabais accordé" : "Majoration"}</span>
                      <span className="tabular-nums">
                        {total < normalTotal ? "−" : "+"}
                        {formatCurrency(Math.abs(normalTotal - total), currency)}
                      </span>
                    </div>
                    <p className="text-xs font-normal opacity-80 tabular-nums">
                      Prix normal {formatCurrency(normalTotal, currency)} → facturé {formatCurrency(total, currency)}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <Label>Type</Label>
                  <Select value={saleType} onChange={(e) => setSaleType(e.target.value as any)}>
                    <option value="VENTE">Vente</option>
                    <option value="DEVIS">Devis</option>
                  </Select>
                </div>
                {saleType === "VENTE" && (
                  <>
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-1 rounded-md bg-secondary/50 p-1 text-xs">
                        {([
                          ["FULL", "Paie tout"],
                          ["PARTIAL", "Paie une partie"],
                          ["NONE", "Ne paie rien"],
                        ] as const).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setPayMode(mode)}
                            className={"rounded px-2 py-1.5 font-medium transition-colors " + (payMode === mode ? "bg-primary text-primary-foreground" : "hover:bg-secondary")}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {payMode !== "NONE" && (
                      <div className="flex items-center justify-between">
                        <Label className="mb-0">Paiement</Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setPayments((prev) => [...prev, newPaymentLine()])}
                          disabled={payments.length >= 4}
                        >
                          <Plus className="h-3 w-3" />
                          Ajouter un mode
                        </Button>
                      </div>
                      )}

                      {payMode !== "NONE" && payments.map((p) => (
                        <div key={p.key} className="flex items-center gap-1.5">
                          <Select value={p.method} onChange={(e) => updatePayment(p.key, { method: e.target.value })} className="w-32 shrink-0">
                            {PAYMENT_METHODS.map((m) => (
                              <option key={m} value={m}>
                                {paymentLabel(m)}
                              </option>
                            ))}
                          </Select>
                          <Input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            placeholder={payMode === "FULL" && payments.length === 1 ? String(total) : "Montant versé"}
                            value={p.amount}
                            onChange={(e) => updatePayment(p.key, { amount: e.target.value })}
                          />
                          {payments.length > 1 && (
                            <>
                              <Button type="button" variant="outline" size="sm" className="h-9 px-2 text-xs" onClick={() => fillRemaining(p.key)} title="Mettre ce qui reste à payer">
                                Solde
                              </Button>
                              <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => removePayment(p.key)} aria-label="Retirer ce mode">
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </>
                          )}
                        </div>
                      ))}

                      <div className="space-y-0.5 rounded-md bg-secondary/50 p-2 text-xs">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Payé</span>
                          <span className="font-medium tabular-nums">{formatCurrency(paidSum, currency)}</span>
                        </div>
                        {overpaid ? (
                          <p className="font-medium text-destructive">Le total payé dépasse le montant de la vente de {formatCurrency(paidSum - total, currency)}.</p>
                        ) : (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Reste à payer</span>
                            <span className={"font-medium tabular-nums " + (remaining > 0.0001 ? "text-warning" : "")}>{formatCurrency(Math.max(remaining, 0), currency)}</span>
                          </div>
                        )}
                      </div>

                      {needsIdentity && (
                        <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2">
                          <p className="text-xs font-medium text-warning">
                            Dette de {formatCurrency(Math.max(remaining, 0), currency)} : le nom et le numéro du client sont obligatoires.
                          </p>
                          {!customerId ? (
                            <>
                              <Input placeholder="Nom du client *" value={debtName} onChange={(e) => setDebtName(e.target.value)} />
                              <Input type="tel" inputMode="tel" placeholder="Numéro de téléphone *" value={debtPhone} onChange={(e) => setDebtPhone(e.target.value)} />
                              <p className="text-[11px] text-muted-foreground">Ou choisissez un client existant en haut du panier.</p>
                            </>
                          ) : existingNeedsPhone ? (
                            <>
                              <p className="text-xs">
                                <span className="font-medium">{selectedCustomer?.name}</span> n'a pas de numéro enregistré.
                              </p>
                              <Input type="tel" inputMode="tel" placeholder="Numéro de téléphone *" value={debtPhone} onChange={(e) => setDebtPhone(e.target.value)} />
                            </>
                          ) : (
                            <p className="text-xs">
                              Client : <span className="font-medium">{selectedCustomer?.name}</span> · {selectedCustomer?.phone}
                            </p>
                          )}
                        </div>
                      )}
                      {fullInvalid && payments.length > 1 && (
                        <p className="text-xs font-medium text-destructive">Le total payé ne couvre pas la vente. Choisissez « Paie une partie » pour enregistrer une dette.</p>
                      )}
                    </div>
                  </>
                )}

                {belowMinimum && (
                  <p className="rounded-md bg-warning/10 p-2 text-xs font-medium text-warning">
                    Total sous le minimum autorisé ({formatCurrency(minimumTotal, currency)}).{" "}
                    {needsApproval ? "L'accord d'un gérant ou du propriétaire sera demandé." : "Vous pouvez valider (gérant/propriétaire)."}
                  </p>
                )}

                <Button className="w-full" size="lg" disabled={!cart.length || cartHasInvalidQty || customInvalid || (saleType === "VENTE" && (overpaid || hasInvalidAmount || fullInvalid || partialInvalid || debtIdentityMissing))} loading={createSale.isPending} onClick={() => (needsApproval ? setApprovalOpen(true) : createSale.mutate(undefined))}>
                  {saleType === "DEVIS" ? "Créer le devis" : "Valider la vente"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={!!receiptSale} onOpenChange={(v) => !v && setReceiptSale(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {receiptSale?.deliveryNumber != null ? `Bordereau n° ${formatDeliveryNumber(receiptSale.deliveryNumber)}` : `Reçu ${receiptSale?.number}`}
            </DialogTitle>
          </DialogHeader>
          {receiptSale && (
            <div className="space-y-2 font-mono text-xs">
              {receiptSale.items.map((it) => (
                <div key={it.id} className="flex justify-between">
                  <span>
                    {itemQtyText(it)} x {it.product?.name || it.productId}
                  </span>
                  <span>{formatCurrency(it.total, currency)}</span>
                </div>
              ))}
              <div className="border-t border-border pt-2 flex justify-between font-semibold">
                <span>TOTAL</span>
                <span>{formatCurrency(receiptSale.totalAmount, currency)}</span>
              </div>
              {receiptSale.type === "VENTE" && (
                <div className="space-y-1 border-t border-dashed border-border pt-2">
                  {receiptSale.salePayments?.map((p) => (
                    <div key={p.id} className="flex justify-between">
                      <span>{paymentLabel(p.method)}</span>
                      <span>{formatCurrency(p.amount, currency)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between">
                    <span>PAYÉ</span>
                    <span>{formatCurrency(receiptSale.paidAmount, currency)}</span>
                  </div>
                  {receiptSale.totalAmount - receiptSale.paidAmount > 0.0001 && (
                    <div className="flex justify-between font-semibold">
                      <span>RESTE À PAYER</span>
                      <span>{formatCurrency(receiptSale.totalAmount - receiptSale.paidAmount, currency)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {receiptSale?.pickupCode && (
            <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
              <p className="font-semibold">Reçu magasinier</p>
              <p className="mt-0.5 text-muted-foreground">
                Remettez-le au client : il le présentera au magasinier pour retirer ses produits. Le code n'est affiché qu'à cet instant ;
                si vous fermez cette fenêtre sans l'avoir imprimé, il faudra générer un nouveau reçu depuis l'historique des ventes.
              </p>
              <p className="mt-2 text-center font-mono text-base font-semibold tracking-widest">{receiptSale.pickupCode.replace(/(.{4})(?=.)/g, "$1-")}</p>
            </div>
          )}
          {receiptSale?.deliveryNumber != null && <PaperSizeSelect />}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {receiptSale && company && (
              <div className="flex flex-wrap gap-2">
                {receiptSale.pickupCode ? (
                  <>
                    <Button onClick={() => printSaleBundle(receiptSale, company, receiptSale.pickupCode!)}>
                      <Printer className="h-4 w-4" />
                      Imprimer les 2 reçus
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => printDeliveryNote(receiptSale, company)}>
                      Bordereau client
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => printPickupSlip(receiptSale, company, receiptSale.pickupCode!)}>
                      Reçu magasinier
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => printSaleDocument(receiptSale, company)}>
                    <Printer className="h-4 w-4" />
                    Imprimer
                  </Button>
                )}
              </div>
            )}
            <Button variant={receiptSale?.pickupCode ? "outline" : "default"} onClick={() => setReceiptSale(null)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={newCustOpen} onOpenChange={(o) => !createCustomer.isPending && setNewCustOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nouveau client</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (newCustName.trim()) createCustomer.mutate();
            }}
          >
            <div>
              <Label>Nom *</Label>
              <Input value={newCustName} onChange={(e) => setNewCustName(e.target.value)} autoFocus required />
            </div>
            <div>
              <Label>Téléphone</Label>
              <Input type="tel" inputMode="tel" value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">Obligatoire seulement si le client doit laisser une dette.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewCustOpen(false)}>
                Annuler
              </Button>
              <Button type="submit" loading={createCustomer.isPending} disabled={!newCustName.trim()}>
                Enregistrer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={approvalOpen} onOpenChange={(o) => !createSale.isPending && setApprovalOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accord du gérant ou du propriétaire</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              createSale.mutate({ email: approvalEmail, password: approvalPassword });
            }}
          >
            <p className="text-sm text-muted-foreground">
              Le total ({formatCurrency(total, currency)}) est sous le minimum ({formatCurrency(minimumTotal, currency)}). Un gérant ou le propriétaire doit saisir ses identifiants pour valider.
            </p>
            <div>
              <Label>Email du gérant / propriétaire</Label>
              <Input type="email" autoComplete="off" value={approvalEmail} onChange={(e) => setApprovalEmail(e.target.value)} required />
            </div>
            <div>
              <Label>Mot de passe</Label>
              <Input type="password" autoComplete="off" value={approvalPassword} onChange={(e) => setApprovalPassword(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setApprovalOpen(false)}>
                Annuler
              </Button>
              <Button type="submit" loading={createSale.isPending}>
                Autoriser et valider
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
