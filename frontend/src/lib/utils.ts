import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number, currency = "XOF"): string {
  try {
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount || 0);
  } catch {
    return `${Math.round(amount || 0).toLocaleString("fr-FR")} ${currency}`;
  }
}

// Quantité lisible : arrondie à 3 décimales, sans zéros inutiles (2,5 ; 20 ; 0,333)
export function formatQty(n: number | null | undefined): string {
  const v = Math.round((Number(n) || 0) * 1000) / 1000;
  return v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
}

// Unité d'une ligne de vente : celle choisie à la vente, sinon l'unité de base du produit.
export function itemUnit(it: { unit?: string | null; product?: { unit?: string } | null }): string {
  return it.unit || it.product?.unit || "";
}

// ---- Tôles vendues à la longueur : quantity = nb de feuilles, pieceLength = longueur d'une feuille (m),
// unitPrice = prix d'UNE feuille. Les documents affichent le prix au mètre.
type LineLike = { quantity: number; unit?: string | null; pieceLength?: number | null; unitPrice?: number; product?: { unit?: string } | null };

export function isLengthLine(it: { pieceLength?: number | null }): boolean {
  return it.pieceLength != null && it.pieceLength > 0;
}

// « 7 feuilles de 10 m »
export function sheetsText(sheets: number, length: number): string {
  return `${formatQty(sheets)} feuille${sheets > 1 ? "s" : ""} de ${formatQty(length)} m`;
}

// Quantité lisible d'une ligne : « 7 feuilles de 10 m (70 m) » ou « 3 sacs »
export function itemQtyText(it: LineLike): string {
  if (isLengthLine(it)) {
    return `${sheetsText(it.quantity, it.pieceLength!)} (${formatQty(it.quantity * it.pieceLength!)} m)`;
  }
  const u = itemUnit(it);
  return `${formatQty(it.quantity)}${u ? ` ${u}` : ""}`;
}

// Prix affiché d'une ligne : prix au mètre pour les tôles, sinon prix unitaire
export function itemShownPrice(it: LineLike): { price: number; per: string | null } {
  if (isLengthLine(it)) return { price: (it.unitPrice ?? 0) / it.pieceLength!, per: "m" };
  return { price: it.unitPrice ?? 0, per: null };
}

export function formatDate(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export function formatDateTime(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
}

export function initials(name: string): string {
  return name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

// N° de bordereau affiché sur 4 chiffres (0001, 0002 ... 2351). Au-delà de 9999, tous les chiffres sont gardés.
export function formatDeliveryNumber(n: number | null | undefined): string {
  return n == null ? "" : String(n).padStart(4, "0");
}

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  NON_APPLICABLE: "—",
  EN_ATTENTE: "À remettre",
  PARTIELLE: "Remise partielle",
  SERVIE: "Servi",
};

export const PAYMENT_LABELS: Record<string, string> = {
  ESPECES: "Espèces",
  MOBILE_MONEY: "Mobile Money",
  CARTE: "Carte",
  VIREMENT: "Virement",
  MIXTE: "Mixte",
  AVOIR: "Avoir",
  ECHANGE: "Échange (produits rapportés)",
};

export function paymentLabel(method: string): string {
  return PAYMENT_LABELS[method] ?? method;
}
