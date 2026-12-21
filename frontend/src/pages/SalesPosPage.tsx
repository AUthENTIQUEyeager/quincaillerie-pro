import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Search, ShoppingCart, UserPlus, Printer, Plus, X, BookOpen, HandCoins, PiggyBank, Wallet, Calculator, RotateCcw } from "lucide-react";
import { api } from "@/lib/api";
import { searchProducts } from "@/lib/productSearch";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDeliveryNumber, formatQty, itemQtyText, paymentLabel } from "@/lib/utils";
import { PaperSizeSelect } from "@/components/common/PaperSizeSelect";
import { printDeliveryNote, printPickupSlip, printSaleBundle, printSaleDocument } from "@/lib/printDocument";
import { PosCreditsTab } from "@/components/pos/PosCreditsTab";
import { PosCatalogTab } from "@/components/pos/PosCatalogTab";
import { PosAvoirsTab } from "@/components/pos/PosAvoirsTab";
import { PosCashTab, PosClosingTab } from "@/components/pos/PosCashTabs";
import { ReturnDialog, type ExchangeCredit } from "@/components/pos/ReturnDialog";
import toast from "react-hot-toast";
import type { Product, Store, Customer, Sale, Company } from "@/types";

// Les tarifs disponibles à la vente, définis sur la fiche produit.
export type PriceTier = "VENTE" | "GROSSISTE" | "REVENDEUR" | "PROMOTIONNEL";
export const TIER_LABELS: Record<PriceTier, string> = {
  VENTE: "Prix de vente",
  GROSSISTE: "Prix grossiste",
  REVENDEUR: "Prix revendeur",
  PROMOTIONNEL: "Prix promotionnel",
};

// Onglets de la caisse et à quoi ils servent
type PosTab = "vente" | "credits" | "avoirs" | "cash" | "arret" | "catalogue";
const TABS: { key: PosTab; label: string; icon: typeof ShoppingCart; help: string }[] = [
  { key: "vente", label: "Vente", icon: ShoppingCart, help: "Encaisser un client : articles, rabais, paiement en espèces ou mobile money, crédit." },
  { key: "credits", label: "Crédits", icon: HandCoins, help: "Encaisser les dettes des clients et suivre qui doit combien." },
  { key: "avoirs", label: "Avoirs", icon: PiggyBank, help: "Argent déposé d'avance par un client : il s'ajoute à son avoir, et il choisit ses articles plus tard." },
  { key: "cash", label: "Cash remis", icon: Wallet, help: "Tout l'argent entré dans la caisse aujourd'hui : ventes, crédits payés et avoirs déposés." },
  { key: "arret", label: "Arrêt de compte", icon: Calculator, help: "Compte depuis le dernier arrêt : montant à remettre, montant remis et écart. Le gérant confirme l'arrêt : les ventes suivantes vont dans le compte du lendemain." },
  { key: "catalogue", label: "Catalogue", icon: BookOpen, help: "Consulter les prix de chaque article et l'ajouter à la vente en un clic." },
];

interface CartLine {
  key: string;
  product: Product;
  unit: string | null; // null = unité de base du produit, sinon la 2e unité (tonne, paquet...)
  qty: string; // texte saisi (permet de taper 2,5) ; nombre de feuilles pour une tôle
  // Tôles vendues à la longueur : longueur d'une feuille en m (texte saisi). null = ligne normale.
  // Dans ce cas le prix unitaire est le prix AU MÈTRE.
  length: string | null;
  price: string; // prix unitaire saisi (modifiable à la main)
  color?: string; // couleur demandée (tôles), facultative
}

// Prix d'une unité alternative : prix saisi sur la fiche produit, sinon prix de base x équivalence.
function altPrice(product: Product): number {
  return product.altSellingPrice ?? product.sellingPrice * (product.altUnitFactor ?? 1);
}
// Prix du tarif choisi ; si ce tarif n'est pas renseigné sur la fiche produit, prix de vente normal.
export function priceForTier(product: Product, tier: PriceTier, alt = false): number {
  const set = (v: number | null | undefined) => (v != null && v > 0 ? v : null);
  product = {
    ...product,
    wholesalePrice: set(product.wholesalePrice),
    resellerPrice: set(product.resellerPrice),
    promoPrice: set(product.promoPrice),
    altSellingPrice: set(product.altSellingPrice),
    altWholesalePrice: set(product.altWholesalePrice),
    altResellerPrice: set(product.altResellerPrice),
  };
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
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round2 = (n: number) => Math.round(n * 100) / 100;
// Nombre saisi (accepte la virgule et les espaces) ; NaN si invalide, null si vide
function parseNum(text: string): number | null {
  const t = text.replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
function qtyOf(l: CartLine): number {
  const n = parseNum(l.qty);
  return n !== null && Number.isFinite(n) && n > 0 ? n : 0;
}
function lengthOf(l: CartLine): number {
  if (l.length === null) return 0;
  const n = parseNum(l.length);
  return n !== null && Number.isFinite(n) && n > 0 ? n : 0;
}
function priceOf(l: CartLine): number {
  const n = parseNum(l.price);
  return n !== null && Number.isFinite(n) ? n : 0;
}
// Mètres vendus sur une ligne de tôle (feuilles x longueur)
function metersOf(l: CartLine): number {
  return round3(qtyOf(l) * lengthOf(l));
}
// Quantité facturée (mètres pour une tôle)
function billedQty(l: CartLine): number {
  return l.length !== null ? metersOf(l) : qtyOf(l);
}
function lineAmount(l: CartLine): number {
  return billedQty(l) * priceOf(l);
}
// Prix de vente normal de l'unité vendue (prix au mètre pour une tôle)
function normalUnitPrice(l: CartLine): number {
  if (l.length !== null) return l.product.sellingPrice;
  return l.unit ? altPrice(l.product) : l.product.sellingPrice;
}
function lineNormal(l: CartLine): number {
  return billedQty(l) * normalUnitPrice(l);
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
function lineError(l: CartLine): string | null {
  const q = qtyOf(l);
  if (q <= 0) return "Quantité invalide";
  const pr = parseNum(l.price);
  if (pr === null || !Number.isFinite(pr)) return "Prix invalide";
  if (l.length !== null) {
    if (!Number.isInteger(q)) return "Nombre de feuilles entier uniquement";
    if (lengthOf(l) <= 0) return "Saisissez la longueur d'une feuille";
    if (lengthOf(l) > 100) return "Longueur trop grande (100 m max)";
    return null;
  }
  if (!l.product.allowDecimal && !Number.isInteger(q)) return "Quantité entière uniquement";
  return null;
}
const newKey = () => Math.random().toString(36).slice(2);
const numText = (n: number) => String(round2(n));

export default function SalesPosPage() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<PosTab>("vente");

  const { data: products } = useQuery({ queryKey: ["products"], queryFn: async () => (await api.get<Product[]>("/products")).data });
  const { data: stores } = useQuery({ queryKey: ["stores"], queryFn: async () => (await api.get<Store[]>("/stores")).data });
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: async () => (await api.get<Customer[]>("/customers")).data });
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [storeId, setStoreId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [priceLevel, setPriceLevel] = useState<PriceTier>("VENTE");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [saleType, setSaleType] = useState<"VENTE" | "DEVIS">("VENTE");
  // Paiement : rabais / montant accepté (liés), espèces, mobile money, billets remis, observation
  const [rabaisText, setRabaisText] = useState("");
  const [acceptedText, setAcceptedText] = useState("");
  const [cashText, setCashText] = useState("");
  const [momoText, setMomoText] = useState("");
  // Payer avec l'avoir du client (argent déposé d'avance)
  const [useAvoir, setUseAvoir] = useState(false);
  // Échange : valeur de produits rapportés qui paie cette vente ; le surplus est rendu ou mis en avoir
  const [returnOpen, setReturnOpen] = useState(false);
  const [exchange, setExchange] = useState<ExchangeCredit | null>(null);
  const [surplusMode, setSurplusMode] = useState<"ESPECES" | "MOBILE_MONEY" | "AVOIR">("ESPECES");
  const [tenderedText, setTenderedText] = useState("");
  const [note, setNote] = useState("");
  // Identité du client à crédit quand aucun client n'est sélectionné (créé à la validation)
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

  // Recherche dans le tarif : nom, SKU ou code-barres
  const matches = useMemo(() => {
    // Recherche tolérante : fautes, abréviations, accents, mots dans le désordre
    if (!products || !search.trim()) return [];
    return searchProducts(products, search).slice(0, 10);
  }, [products, search]);

  function addToCart(product: Product) {
    setCart((prev) => {
      // Tôle : chaque ajout crée une nouvelle ligne (une longueur par ligne : 7 x 10 m, 8 x 4,5 m...)
      if (product.soldByLength) {
        return [...prev, { key: newKey(), product, unit: null, qty: "1", length: "", price: numText(priceForTier(product, priceLevel)) }];
      }
      // Même produit, même unité : on augmente la quantité de la ligne existante
      const existing = prev.find((l) => l.product.id === product.id && l.unit === null && l.length === null);
      if (existing) return prev.map((l) => (l.key === existing.key ? { ...l, qty: String(round3(qtyOf(l) + 1)) } : l));
      return [...prev, { key: newKey(), product, unit: null, qty: "1", length: null, price: numText(priceForTier(product, priceLevel)) }];
    });
  }
  function pickProduct(product: Product) {
    addToCart(product);
    setSearch("");
    setSearchOpen(false);
    searchRef.current?.focus();
  }
  // Depuis l'onglet Catalogue : ajoute l'article puis revient à la vente
  function addFromCatalog(product: Product) {
    addToCart(product);
    setTab("vente");
    toast.success(`${product.name} ajouté à la vente`);
  }

  // Depuis l'onglet Avoirs : le client choisit ses articles, payés avec son avoir
  function applyCustomerAvoir(customer: Customer) {
    setCustomerId(customer.id);
    setUseAvoir(true);
    setSaleType("VENTE");
    setTab("vente");
    toast.success(`Choisissez les articles de ${customer.name} : ils seront payés avec son avoir.`);
    setTimeout(() => searchRef.current?.focus(), 50);
  }

  function patchLine(key: string, patch: Partial<CartLine>) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  const decimalOk = (text: string) => /^[\d\s]*[.,]?\d*$/.test(text);
  function setLineUnit(key: string, unit: string | null) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, unit, price: numText(priceForTier(l.product, priceLevel, unit !== null)) } : l)));
  }
  // Niveau de prix : s'applique à toutes les lignes et aux articles ajoutés ensuite
  function applyPriceLevel(tier: PriceTier) {
    setPriceLevel(tier);
    setCart((prev) => prev.map((l) => ({ ...l, price: numText(priceForTier(l.product, tier, l.unit !== null)) })));
  }
  // Tôle : nouvelle longueur du même article, juste sous la ligne (même prix au mètre, même couleur)
  function addLength(key: string) {
    setCart((prev) => {
      const i = prev.findIndex((l) => l.key === key);
      if (i < 0) return prev;
      const src = prev[i];
      const copy: CartLine = { key: newKey(), product: src.product, unit: null, qty: "1", length: "", price: src.price, color: src.color };
      return [...prev.slice(0, i + 1), copy, ...prev.slice(i + 1)];
    });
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
  const cartHasInvalidLine = cart.some((l) => lineError(l) !== null);

  const subtotal = round2(cart.reduce((sum, l) => sum + lineAmount(l), 0));
  // Total au prix de vente normal : sert à calculer automatiquement le rabais accordé
  const normalTotal = round2(cart.reduce((sum, l) => sum + lineNormal(l), 0));

  // Rabais et montant accepté sont liés : saisir l'un calcule l'autre.
  useEffect(() => {
    setRabaisText("");
    setAcceptedText("");
  }, [cart]);
  const acceptedParsed = parseNum(acceptedText);
  const acceptedInvalid = acceptedParsed !== null && !Number.isFinite(acceptedParsed);
  const rabaisInvalid = (() => {
    const r = parseNum(rabaisText);
    return r !== null && (!Number.isFinite(r) || r > subtotal + 0.001);
  })();
  const total = acceptedParsed !== null && Number.isFinite(acceptedParsed) ? acceptedParsed : subtotal; // net à payer
  const adjustment = round2(subtotal - total); // > 0 : rabais sur le total ; < 0 : majoration
  function onRabais(text: string) {
    if (!decimalOk(text)) return;
    setRabaisText(text);
    const r = parseNum(text);
    setAcceptedText(r === null || !Number.isFinite(r) ? "" : numText(Math.max(subtotal - r, 0)));
  }
  function onAccepted(text: string) {
    if (!decimalOk(text)) return;
    setAcceptedText(text);
    const a = parseNum(text);
    setRabaisText(a === null || !Number.isFinite(a) ? "" : a <= subtotal ? numText(subtotal - a) : "");
  }
  // Arrondi vers le bas au multiple choisi (ex. 15 350 -> 15 000)
  function roundDown(step: number) {
    const rounded = Math.floor(total / step) * step;
    onAccepted(numText(rounded));
  }

  const minimumTotal = cart.reduce((sum, l) => sum + minLineTotal(l), 0);
  const belowMinimum = cart.length > 0 && total < minimumTotal - 0.01;
  const canSellBelowMinimum = role === "PROPRIETAIRE" || role === "GERANT" || role === "SUPER_ADMIN";
  const needsApproval = belowMinimum && !canSellBelowMinimum;

  // Échange (produits rapportés) d'abord, puis avoir du client, jusqu'au net à payer
  const exchangeUsed = saleType === "VENTE" && exchange ? round2(Math.min(exchange.amount, total)) : 0;
  const exchangeSurplus = exchange ? round2(exchange.amount - exchangeUsed) : 0;
  const selectedCustomer = customers?.find((c) => c.id === customerId);
  const availableAvoir = selectedCustomer?.credit ?? 0;
  const avoirUsed = saleType === "VENTE" && useAvoir && availableAvoir > 0.005 ? round2(Math.min(availableAvoir, Math.max(total - exchangeUsed, 0))) : 0;

  // Paiement : avoir + espèces + mobile money ; le reste est à crédit
  const cash = parseNum(cashText);
  const momo = parseNum(momoText);
  const tendered = parseNum(tenderedText);
  const hasInvalidAmount = [cash, momo, tendered].some((v) => v !== null && !Number.isFinite(v));
  const cashNum = cash !== null && Number.isFinite(cash) ? cash : 0;
  const momoNum = momo !== null && Number.isFinite(momo) ? momo : 0;
  const paidSum = round2(exchangeUsed + avoirUsed + cashNum + momoNum);
  const remaining = round2(total - paidSum);
  const overpaid = paidSum > total + 0.0001;
  const tenderedNum = tendered !== null && Number.isFinite(tendered) ? tendered : 0;
  const change = tenderedNum > 0 ? round2(tenderedNum - cashNum) : 0;
  const tenderedShort = tenderedNum > 0 && tenderedNum < cashNum - 0.001;
  function payAll(mode: "CASH" | "MOMO" | "CREDIT") {
    const due = round2(Math.max(total - exchangeUsed - avoirUsed, 0));
    setCashText(mode === "CASH" && due > 0 ? numText(due) : "");
    setMomoText(mode === "MOMO" && due > 0 ? numText(due) : "");
    if (mode !== "CASH") setTenderedText("");
  }

  // Reste à crédit -> client identifié (nom + téléphone) obligatoire.
  const isDebt = saleType === "VENTE" && remaining > 0.0001;
  const existingNeedsPhone = !!selectedCustomer && !selectedCustomer.phone?.trim();
  const debtIdentityMissing = isDebt && (customerId ? existingNeedsPhone && !debtPhone.trim() : !debtName.trim() || !debtPhone.trim());

  function resetSale() {
    setCart([]);
    setCustomerId("");
    setUseAvoir(false);
    setExchange(null);
    setSurplusMode("ESPECES");
    setCashText("");
    setMomoText("");
    setTenderedText("");
    setNote("");
    setDebtName("");
    setDebtPhone("");
  }

  const createSale = useMutation({
    mutationFn: async (approval?: { email: string; password: string }) => {
      if (cartHasInvalidLine) throw new Error("Une ligne est invalide (vérifiez les lignes en rouge).");
      if (acceptedInvalid || rabaisInvalid) throw new Error("Le rabais ou le montant accepté est invalide.");
      if (saleType === "VENTE") {
        if (hasInvalidAmount) throw new Error("Un montant de paiement est invalide.");
        if (overpaid) throw new Error("Le total payé dépasse le net à payer.");
        if (debtIdentityMissing) throw new Error("Reste à crédit : le nom et le numéro de téléphone du client sont obligatoires.");
      }

      // Identification du client à crédit : client existant (téléphone complété si besoin) ou nouveau client
      let debtorId = customerId || null;
      if (isDebt) {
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
        saleType === "DEVIS"
          ? []
          : [
              { method: "ECHANGE", amount: exchangeUsed },
              { method: "AVOIR", amount: avoirUsed },
              { method: "ESPECES", amount: cashNum },
              { method: "MOBILE_MONEY", amount: momoNum },
            ].filter((p) => p.amount > 0);
      const payload = {
        storeId: effectiveStoreId,
        customerId: debtorId,
        type: saleType,
        items: cart.map((l) =>
          l.length !== null
            ? // Tôle : quantité = feuilles, prix envoyé = prix d'UNE feuille (prix au mètre x longueur)
              { productId: l.product.id, quantity: qtyOf(l), pieceLength: lengthOf(l), unitPrice: priceOf(l) * lengthOf(l), discount: 0, color: l.color?.trim() || null }
            : { productId: l.product.id, quantity: qtyOf(l), unit: l.unit, unitPrice: priceOf(l), discount: 0 }
        ),
        discount: adjustment,
        note: note.trim() || null,
        paidAmount: lines.reduce((sum, l) => sum + l.amount, 0),
        payments: lines,
        ...(exchangeUsed > 0 && exchange ? { returnId: exchange.returnId } : {}),
        ...(approval ? { approval } : {}),
      };
      const { data } = await api.post<Sale>("/sales", payload);
      // Échange : la valeur rapportée qui dépasse la vente est rendue au client ou mise en avoir
      if (saleType === "VENTE" && exchange && exchangeSurplus > 0.005) {
        try {
          await api.post(`/returns/${exchange.returnId}/settle`, surplusMode === "AVOIR" ? { mode: "AVOIR", customerId: debtorId ?? exchange.customerId } : { mode: "REMBOURSEMENT", method: surplusMode });
          toast.success(surplusMode === "AVOIR" ? `${formatCurrency(exchangeSurplus, currency)} mis sur l'avoir du client` : `Rendre ${formatCurrency(exchangeSurplus, currency)} au client`);
        } catch {
          toast.error("Le surplus de l'échange n'a pas été réglé : réglez-le dans « Retour / échange ».");
        }
      }
      return data;
    },
    onSuccess: async (sale) => {
      toast.success(saleType === "DEVIS" ? "Devis créé" : `Vente ${sale.number} enregistrée`);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["stock"] });
      queryClient.invalidateQueries({ queryKey: ["sales"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-debts"] });
      queryClient.invalidateQueries({ queryKey: ["customer-credit"] });
      queryClient.invalidateQueries({ queryKey: ["returns-open"] });
      queryClient.invalidateQueries({ queryKey: ["cash-day"] });
      setReceiptSale(sale);
      setApprovalOpen(false);
      setApprovalEmail("");
      setApprovalPassword("");
      resetSale();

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

  const current = TABS.find((t) => t.key === tab)!;
  const canSubmit =
    cart.length > 0 &&
    !cartHasInvalidLine &&
    !acceptedInvalid &&
    !rabaisInvalid &&
    (saleType === "DEVIS" || (!overpaid && !hasInvalidAmount && !debtIdentityMissing));
  const autoRebate = round2(normalTotal - total);

  return (
    <div>
      <PageHeader title="Vente rapide" description={current.help} />

      {/* Onglets de la caisse */}
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-border scrollbar-thin">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={
              "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors " +
              (tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            <t.icon className="h-4 w-4" />
            {t.label}
            {t.key === "vente" && cart.length > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">{cart.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === "credits" && <PosCreditsTab />}
      {tab === "avoirs" && <PosAvoirsTab onUse={applyCustomerAvoir} />}
      {tab === "cash" && <PosCashTab />}
      {tab === "arret" && <PosClosingTab />}
      <ReturnDialog
        open={returnOpen}
        onOpenChange={setReturnOpen}
        currency={currency}
        onExchange={(credit) => {
          setExchange(credit);
          setSurplusMode("ESPECES");
          setSaleType("VENTE");
          setTab("vente");
          if (credit.customerId) setCustomerId(credit.customerId);
          toast.success(`Ajoutez les nouveaux produits : ${formatCurrency(credit.amount, currency)} déjà payés par le retour ${credit.number}.`);
          setTimeout(() => searchRef.current?.focus(), 50);
        }}
      />
      {tab === "catalogue" && <PosCatalogTab products={products ?? []} priceLevel={priceLevel} onAdd={addFromCatalog} />}

      <div className={"grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] " + (tab === "vente" ? "" : "hidden")}>
        {/* ---------------- Nouvelle vente ---------------- */}
        <Card className="self-start">
          <CardContent className="space-y-4 pt-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">{saleType === "DEVIS" ? "Nouveau devis" : "Nouvelle vente"}</h2>
              <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setReturnOpen(true)} title="Le client rapporte des produits achetés">
                <RotateCcw className="h-3.5 w-3.5" />
                Retour / échange
              </Button>
              <div className="flex rounded-md bg-secondary p-0.5 text-xs">
                {(["VENTE", "DEVIS"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setSaleType(t)}
                    className={"rounded px-3 py-1 font-medium " + (saleType === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}
                  >
                    {t === "VENTE" ? "Vente" : "Devis"}
                  </button>
                ))}
              </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Client</Label>
                <div className="flex gap-1.5">
                  <Select
                    value={customerId}
                    onChange={(e) => {
                      setCustomerId(e.target.value);
                      setUseAvoir((customers?.find((c) => c.id === e.target.value)?.credit ?? 0) > 0.005);
                    }}
                  >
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
              </div>
              <div>
                <Label>Niveau de prix</Label>
                <Select value={priceLevel} onChange={(e) => applyPriceLevel(e.target.value as PriceTier)}>
                  {(Object.keys(TIER_LABELS) as PriceTier[]).map((t) => (
                    <option key={t} value={t}>
                      {TIER_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {customerId ? `Client : ${selectedCustomer?.name ?? ""}${selectedCustomer?.phone ? ` · ${selectedCustomer.phone}` : ""}` : "Client comptant (sans nom) : pas de crédit possible sans nom et téléphone."}
              </p>
              {stores.length > 1 && (
                <Select value={effectiveStoreId} onChange={(e) => setStoreId(e.target.value)} className="h-8 w-auto text-xs" aria-label="Dépôt">
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            <div className="relative">
              <Label>Article</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  placeholder="Chercher dans le tarif : nom, SKU ou code-barres…"
                  className="pl-9"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSearchOpen(true);
                  }}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && matches[0]) {
                      e.preventDefault();
                      pickProduct(matches[0]);
                    }
                    if (e.key === "Escape") setSearchOpen(false);
                  }}
                  autoFocus
                />
              </div>
              {searchOpen && search.trim() !== "" && (
                <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-card shadow-lg scrollbar-thin">
                  {matches.length === 0 ? (
                    <p className="p-3 text-sm text-muted-foreground">Aucun article trouvé.</p>
                  ) : (
                    matches.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pickProduct(p)}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{p.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {p.sku} · stock {formatQty(p.totalStock ?? 0)} {p.unit}
                            {p.soldByLength ? " · prix au mètre" : ""}
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-primary">{formatCurrency(priceForTier(p, priceLevel), currency)}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Lignes de la vente */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Article</th>
                    <th className="py-2 pr-2 font-medium">Qté</th>
                    <th className="py-2 pr-2 font-medium">P.U.</th>
                    <th className="py-2 pr-2 text-right font-medium">Montant</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {cart.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                        Cherchez un article ci-dessus pour commencer la vente.
                      </td>
                    </tr>
                  )}
                  {cart.map((l) => {
                    const err = lineError(l);
                    const overStock = (stockDemand.get(l.product.id) ?? 0) > (l.product.totalStock ?? 0) + 1e-9;
                    const rebate = lineNormal(l) - lineAmount(l);
                    return (
                      <tr key={l.key} className="border-b border-border align-top">
                        <td className="py-2 pr-2">
                          <p className="font-medium leading-tight">{l.product.name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {TIER_LABELS[priceLevel]} : {formatCurrency(priceForTier(l.product, priceLevel, l.unit !== null), currency)}
                            {l.length !== null ? " / m" : ` / ${l.unit ?? l.product.unit}`}
                          </p>
                          {l.product.altUnit && l.length === null && (
                            <Select value={l.unit ?? ""} onChange={(e) => setLineUnit(l.key, e.target.value || null)} className="mt-1 h-7 px-1.5 text-xs">
                              <option value="">{l.product.unit}</option>
                              <option value={l.product.altUnit}>
                                {l.product.altUnit} (= {formatQty(l.product.altUnitFactor ?? 1)} {l.product.unit})
                              </option>
                            </Select>
                          )}
                          {l.length !== null && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="whitespace-nowrap">{qtyOf(l) > 1 ? "feuilles" : "feuille"} de</span>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={l.length}
                                onChange={(e) => decimalOk(e.target.value) && patchLine(l.key, { length: e.target.value })}
                                onFocus={(e) => e.target.select()}
                                placeholder="long."
                                aria-label="Longueur d'une feuille (m)"
                                autoFocus={l.length === ""}
                                className="h-7 w-16 px-1 text-center text-sm tabular-nums"
                              />
                              <span className="whitespace-nowrap">m{lengthOf(l) > 0 ? ` = ${formatQty(metersOf(l))} m` : ""}</span>
                            </div>
                          )}
                          {l.length !== null && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <Input
                                type="text"
                                value={l.color ?? ""}
                                onChange={(e) => patchLine(l.key, { color: e.target.value })}
                                placeholder="Couleur (facultatif)"
                                aria-label="Couleur de la tôle"
                                maxLength={40}
                                className="h-7 w-32 px-2 text-xs"
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => addLength(l.key)}
                                title="Ajouter une autre longueur de la même tôle"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Longueur
                              </Button>
                            </div>
                          )}
                          {rebate > 0.005 && (
                            // Rabais calculé automatiquement : prix normal comparé au prix saisi
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              Prix normal <span className="line-through">{formatCurrency(lineNormal(l), currency)}</span> · rabais{" "}
                              <span className="font-medium text-warning">−{formatCurrency(rebate, currency)}</span>
                            </p>
                          )}
                          {err && <p className="mt-1 text-xs font-medium text-destructive">{err}</p>}
                          {!err && overStock && saleType === "VENTE" && (
                            <p className="mt-1 text-xs font-medium text-warning">
                              Stock insuffisant ({formatQty(l.product.totalStock ?? 0)} {l.product.unit} dispo) : le stock passera en négatif.
                            </p>
                          )}
                        </td>
                        <td className="py-2 pr-2">
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={l.qty}
                            onChange={(e) => decimalOk(e.target.value) && patchLine(l.key, { qty: e.target.value })}
                            onFocus={(e) => e.target.select()}
                            aria-label="Quantité"
                            className="h-9 w-16 px-2 text-center tabular-nums"
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={l.price}
                            onChange={(e) => decimalOk(e.target.value) && patchLine(l.key, { price: e.target.value })}
                            onFocus={(e) => e.target.select()}
                            aria-label={l.length !== null ? "Prix au mètre" : "Prix unitaire"}
                            title={l.length !== null ? "Prix au mètre" : "Prix unitaire"}
                            className={"h-9 w-24 px-2 text-right font-medium tabular-nums " + (rebate > 0.005 ? "border-warning" : "")}
                          />
                          {l.length !== null && <p className="mt-0.5 text-[11px] text-muted-foreground">par mètre</p>}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-2 pt-4 text-right font-medium tabular-nums">{formatCurrency(lineAmount(l), currency)}</td>
                        <td className="py-2 pt-2.5">
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeLine(l.key)} aria-label="Retirer la ligne">
                            <X className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* ---------------- Paiement ---------------- */}
        <Card className="self-start lg:sticky lg:top-20">
          <CardContent className="space-y-3 pt-5">
            <h2 className="font-display text-lg font-semibold">Paiement</h2>
            <div className="space-y-1 text-sm">
              {normalTotal - subtotal > 0.005 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Prix normal</span>
                  <span className="tabular-nums line-through">{formatCurrency(normalTotal, currency)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Total</span>
                <span className="font-medium tabular-nums">{formatCurrency(subtotal, currency)}</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label className="mb-0">Rabais</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={rabaisText}
                onChange={(e) => onRabais(e.target.value)}
                onFocus={(e) => e.target.select()}
                placeholder="0"
                aria-label="Rabais"
                disabled={!cart.length}
                className={"h-9 w-40 text-right tabular-nums " + (rabaisInvalid ? "border-destructive" : "")}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label className="mb-0">Montant accepté (après rabais)</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={acceptedText}
                onChange={(e) => onAccepted(e.target.value)}
                onFocus={(e) => e.target.select()}
                placeholder={cart.length ? `ex. ${numText(subtotal)}` : "0"}
                aria-label="Montant accepté"
                disabled={!cart.length}
                className={"h-9 w-40 text-right tabular-nums " + (acceptedInvalid ? "border-destructive" : belowMinimum ? "border-warning" : "")}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!cart.length || total < 500} onClick={() => roundDown(500)}>
                Arrondir à 500
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={!cart.length || total < 1000} onClick={() => roundDown(1000)}>
                Arrondir à 1 000
              </Button>
            </div>
            {rabaisInvalid && <p className="text-xs font-medium text-destructive">Le rabais dépasse le total.</p>}

            <div className="flex items-end justify-between border-t border-border pt-3">
              <span className="font-semibold">Net à payer</span>
              <span className="font-display text-3xl font-bold tabular-nums text-primary">{formatCurrency(total, currency)}</span>
            </div>
            {cart.length > 0 && Math.abs(autoRebate) > 0.005 && (
              // Comparaison automatique avec le prix normal, dès que les prix ou le montant changent
              <div className={"rounded-md p-2 text-sm font-medium " + (autoRebate > 0 ? "bg-warning/10 text-warning" : "bg-success/10 text-success")}>
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span>{autoRebate > 0 ? "Rabais accordé" : "Majoration"}</span>
                  <span className="tabular-nums">
                    {autoRebate > 0 ? "−" : "+"}
                    {formatCurrency(Math.abs(autoRebate), currency)}
                  </span>
                </div>
                <p className="text-xs font-normal opacity-80 tabular-nums">
                  Prix normal {formatCurrency(normalTotal, currency)} → net {formatCurrency(total, currency)}
                </p>
              </div>
            )}
            {belowMinimum && (
              <p className="rounded-md bg-warning/10 p-2 text-xs font-medium text-warning">
                Sous le minimum autorisé ({formatCurrency(minimumTotal, currency)}).{" "}
                {needsApproval ? "L'accord d'un gérant ou du propriétaire sera demandé." : "Vous pouvez valider (gérant/propriétaire)."}
              </p>
            )}

            {saleType === "VENTE" && (
              <>
                {exchange && (
                  <div className="space-y-1 rounded-md border border-primary/40 bg-primary/10 p-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        Échange : retour {exchange.number} ({formatCurrency(exchange.amount, currency)})
                      </span>
                      <button type="button" onClick={() => setExchange(null)} className="text-xs text-muted-foreground underline" title="Le retour reste enregistré : il pourra être réglé plus tard">
                        retirer
                      </button>
                    </div>
                    {cart.length > 0 && (
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span>Payé par les produits rapportés</span>
                        <span className="font-semibold text-success">{formatCurrency(exchangeUsed, currency)}</span>
                      </div>
                    )}
                    {cart.length > 0 && exchangeSurplus > 0.005 && (
                      <div className="space-y-1 border-t border-primary/30 pt-1">
                        <div className="flex justify-between gap-3 font-semibold tabular-nums text-warning">
                          <span>Surplus à rendre au client</span>
                          <span>{formatCurrency(exchangeSurplus, currency)}</span>
                        </div>
                        <div className="flex flex-wrap gap-1 text-xs">
                          {(
                            [
                              ["ESPECES", "En espèces"],
                              ["MOBILE_MONEY", "En mobile money"],
                              ["AVOIR", "Mettre en avoir"],
                            ] as const
                          ).map(([k, label]) => (
                            <button
                              key={k}
                              type="button"
                              disabled={k === "AVOIR" && !customerId && !exchange.customerId}
                              onClick={() => setSurplusMode(k)}
                              className={"rounded-md border px-2 py-1 disabled:opacity-40 " + (surplusMode === k ? "border-primary bg-primary text-primary-foreground" : "border-border")}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {cart.length > 0 && total - exchangeUsed > 0.005 && (
                      <p className="text-xs font-medium text-warning">Le client paie la différence : {formatCurrency(round2(total - exchangeUsed), currency)}</p>
                    )}
                  </div>
                )}
                {availableAvoir > 0.005 && (
                  <div className="rounded-md border border-success/40 bg-success/10 p-2 text-sm">
                    <label className="flex items-center gap-2 font-medium">
                      <input type="checkbox" checked={useAvoir} onChange={(e) => setUseAvoir(e.target.checked)} className="h-4 w-4" />
                      Payer avec l'avoir de {selectedCustomer?.name} ({formatCurrency(availableAvoir, currency)})
                    </label>
                    {useAvoir && cart.length > 0 && (
                      <div className="mt-1 space-y-0.5 tabular-nums">
                        <div className="flex justify-between">
                          <span>Payé par l'avoir</span>
                          <span className="font-semibold text-success">{formatCurrency(avoirUsed, currency)}</span>
                        </div>
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Avoir restant après la vente</span>
                          <span>{formatCurrency(round2(availableAvoir - avoirUsed), currency)}</span>
                        </div>
                        {total - avoirUsed > 0.005 && (
                          <p className="text-xs font-medium text-warning">Reste à payer : {formatCurrency(round2(total - avoirUsed), currency)} (espèces, mobile money ou crédit)</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label>Espèces</Label>
                    <Input type="text" inputMode="decimal" value={cashText} onChange={(e) => decimalOk(e.target.value) && setCashText(e.target.value)} onFocus={(e) => e.target.select()} placeholder="0" className="tabular-nums" />
                  </div>
                  <div>
                    <Label>Mobile money / dépôt</Label>
                    <Input type="text" inputMode="decimal" value={momoText} onChange={(e) => decimalOk(e.target.value) && setMomoText(e.target.value)} onFocus={(e) => e.target.select()} placeholder="0" className="tabular-nums" />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 [&>*]:flex-1 [&>*]:whitespace-nowrap">
                  <Button type="button" variant="outline" size="sm" disabled={!cart.length} onClick={() => payAll("CASH")}>
                    Tout espèces
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={!cart.length} onClick={() => payAll("MOMO")}>
                    Tout mobile money
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={!cart.length} onClick={() => payAll("CREDIT")}>
                    Tout à crédit
                  </Button>
                </div>
                <div>
                  <Label>Billets remis par le client (pour la monnaie)</Label>
                  <Input type="text" inputMode="decimal" value={tenderedText} onChange={(e) => decimalOk(e.target.value) && setTenderedText(e.target.value)} onFocus={(e) => e.target.select()} placeholder="facultatif" className="tabular-nums" />
                </div>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span>Monnaie à rendre</span>
                    <span className="font-medium tabular-nums">{formatCurrency(Math.max(change, 0), currency)}</span>
                  </div>
                  {tenderedShort && <p className="text-xs font-medium text-destructive">Les billets remis ne couvrent pas la part en espèces.</p>}
                  {overpaid ? (
                    <p className="text-xs font-medium text-destructive">Le total payé dépasse le net à payer de {formatCurrency(paidSum - total, currency)}.</p>
                  ) : (
                    <div className="flex justify-between">
                      <span>Reste à crédit (complément non payé)</span>
                      <span className={"font-medium tabular-nums " + (remaining > 0.0001 ? "text-warning" : "")}>{formatCurrency(Math.max(remaining, 0), currency)}</span>
                    </div>
                  )}
                </div>

                {isDebt && cart.length > 0 && (
                  <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2">
                    <p className="text-xs font-medium text-warning">Un reste à crédit demande le nom et le numéro du client.</p>
                    {!customerId ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input placeholder="Nom du client *" value={debtName} onChange={(e) => setDebtName(e.target.value)} />
                        <Input type="tel" inputMode="tel" placeholder="Numéro de téléphone *" value={debtPhone} onChange={(e) => setDebtPhone(e.target.value)} />
                      </div>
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
              </>
            )}

            <div>
              <Label>Observation</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="facultatif" maxLength={500} />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button size="lg" disabled={!canSubmit} loading={createSale.isPending} onClick={() => (needsApproval ? setApprovalOpen(true) : createSale.mutate(undefined))}>
                {saleType === "DEVIS" ? "Créer le devis" : "Enregistrer la vente"}
              </Button>
              <Button size="lg" variant="outline" onClick={resetSale} disabled={createSale.isPending}>
                Vider
              </Button>
            </div>
          </CardContent>
        </Card>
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
              {(() => {
                // Rabais accordé par rapport au prix de vente normal (tarif, lignes et total)
                const normal = receiptSale.items.reduce((sum, it) => sum + it.quantity * it.unitPrice + (it.priceDiscount ?? 0), 0);
                const rebate = normal - receiptSale.totalAmount;
                return rebate > 0.005 ? (
                  <div className="space-y-0.5 border-t border-border pt-2">
                    <div className="flex justify-between">
                      <span>Prix normal</span>
                      <span>{formatCurrency(normal, currency)}</span>
                    </div>
                    <div className="flex justify-between font-semibold text-warning">
                      <span>RABAIS ACCORDÉ</span>
                      <span>−{formatCurrency(rebate, currency)}</span>
                    </div>
                  </div>
                ) : null;
              })()}
              {receiptSale.note && <p className="border-t border-border pt-2">Observation : {receiptSale.note}</p>}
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
