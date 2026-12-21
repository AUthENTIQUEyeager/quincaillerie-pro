import { formatCurrency, formatDate, formatDateTime, paymentLabel } from "@/lib/utils";
import { esc, printHtml } from "@/lib/printDocument";
import type { Company } from "@/types";

// ------------------------------ Cash remis / arrêt de compte / avoirs ------------------------------

export interface CashLine {
  method: string;
  sales: number;
  debts: number;
  deposits: number;
  refunds: number;
  returns?: number; // produits rapportés remboursés en argent
  total: number;
}
export interface CashDay {
  byMethod: CashLine[];
  totals: Omit<CashLine, "method">;
  avoirUsed: number;
  exchangeUsed?: number; // ventes payées par un échange (produits rapportés)
  salesCount: number;
  creditSales?: number;
  toRemit?: number;
  cash: { received: number; expenses: number; supplierPaid: number; refunds: number; returns?: number; expected: number };
}
export interface CashClosing {
  id: string;
  dayStart: string;
  dayEnd: string;
  userName: string;
  counts: Record<string, number>;
  countedCash: number;
  expectedCash: number;
  difference: number;
  totalCollected: number;
  details: CashDay | null;
  note?: string | null;
  createdAt: string;
}
export interface DepositMove {
  id: string;
  type: "DEPOT" | "UTILISATION" | "REMBOURSEMENT" | "ANNULATION";
  amount: number;
  method?: string | null;
  note?: string | null;
  userName?: string | null;
  createdAt: string;
  sale?: { id: string; number: string; deliveryNumber: number | null } | null;
}

// Billets et pièces F CFA (« b » = billet, « p » = pièce)
export const DENOMINATIONS: { key: string; value: number; kind: "Billet" | "Pièce" }[] = [
  { key: "b10000", value: 10000, kind: "Billet" },
  { key: "b5000", value: 5000, kind: "Billet" },
  { key: "b2000", value: 2000, kind: "Billet" },
  { key: "b1000", value: 1000, kind: "Billet" },
  { key: "b500", value: 500, kind: "Billet" },
  { key: "p500", value: 500, kind: "Pièce" },
  { key: "p250", value: 250, kind: "Pièce" },
  { key: "p200", value: 200, kind: "Pièce" },
  { key: "p100", value: 100, kind: "Pièce" },
  { key: "p50", value: 50, kind: "Pièce" },
  { key: "p25", value: 25, kind: "Pièce" },
  { key: "p10", value: 10, kind: "Pièce" },
  { key: "p5", value: 5, kind: "Pièce" },
];

export const MOVE_LABELS: Record<string, string> = {
  DEPOT: "Dépôt",
  UTILISATION: "Achat payé avec l'avoir",
  REMBOURSEMENT: "Remboursé au client",
  ANNULATION: "Vente annulée : avoir rendu",
  RETOUR: "Produits rapportés mis en avoir",
};

export const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Début et fin de la journée locale (AAAA-MM-JJ) en ISO pour le serveur. */
export function dayRange(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const from = new Date(y, (m || 1) - 1, d || 1);
  const to = new Date(y, (m || 1) - 1, (d || 1) + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

const TICKET_CSS = `
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 74mm; margin: 0 auto; font-family: "Courier New", monospace; font-size: 11px; color: #000; }
  .center { text-align: center; }
  .logo { max-height: 50px; max-width: 60mm; object-fit: contain; display: block; margin: 0 auto 4px; }
  .company-name { font-size: 14px; font-weight: 700; }
  .sep { border-top: 1px dashed #000; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .b { font-weight: 700; }
  .big { font-size: 14px; font-weight: 700; }
  .sign { margin-top: 22px; display: flex; justify-content: space-between; }`;

function ticket(company: Company, title: string, body: string) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${TICKET_CSS}</style></head><body>
  <div class="center">
    ${company.logo ? `<img class="logo" src="${esc(company.logo)}" alt="">` : ""}
    <div class="company-name">${esc(company.name)}</div>
    ${company.address ? `<div>${esc(company.address)}</div>` : ""}
    ${company.phone ? `<div>Tél : ${esc(company.phone)}</div>` : ""}
  </div>
  <div class="sep"></div>
  <div class="center b">${esc(title)}</div>
  ${body}
</body></html>`;
}

/** Reçu remis au client pour un dépôt (ou un remboursement) d'avoir. */
export function printDepositReceipt(
  company: Company,
  d: { type: "DEPOT" | "REMBOURSEMENT"; customer: string; phone?: string | null; amount: number; method: string; credit: number; by?: string | null; note?: string | null; date: string }
) {
  const money = (n: number) => esc(formatCurrency(n, company.currency || "XOF"));
  const title = d.type === "DEPOT" ? "REÇU DE DÉPÔT (AVOIR)" : "REMBOURSEMENT D'AVOIR";
  printHtml(
    ticket(
      company,
      title,
      `<div>${esc(formatDateTime(d.date))}</div>
  <div>Client : ${esc(d.customer)}${d.phone ? ` (${esc(d.phone)})` : ""}</div>
  ${d.by ? `<div>Caissier : ${esc(d.by)}</div>` : ""}
  <div class="sep"></div>
  <div class="row big"><span>${d.type === "DEPOT" ? "Montant reçu" : "Montant rendu"}</span><span>${money(d.amount)}</span></div>
  <div class="row"><span>Mode</span><span>${esc(paymentLabel(d.method))}</span></div>
  ${d.note ? `<div>Note : ${esc(d.note)}</div>` : ""}
  <div class="sep"></div>
  <div class="row b"><span>Avoir disponible</span><span>${money(d.credit)}</span></div>
  <div class="center" style="margin-top:6px">${d.type === "DEPOT" ? "À utiliser pour vos prochains achats." : ""}</div>
  <div class="sign"><span>Client</span><span>Caisse</span></div>`
    )
  );
}

// ------------------------------ Arrêt de caisse (remise au patron) ------------------------------

export interface ClosingView {
  day: string | Date; // journée arrêtée
  data: CashDay;
  remitted: number | null; // montant remis au patron
  counts?: Record<string, number>;
  note?: string | null;
  userName?: string | null;
  createdAt?: string | null;
  period?: { from: string | Date; to: string | Date }; // compte : depuis l'arrêt précédent jusqu'à cet arrêt
}

/** « du 20/12 à 18:05 au 21/12 à 18:10 » */
export function periodText(p: { from: string | Date; to: string | Date }): string {
  const f = (d: string | Date) => new Date(d).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(" ", " à ");
  return `du ${f(p.from)} au ${f(p.to)}`;
}

/** Montant à remettre (anciens arrêts : recalculé à partir du détail). */
export function toRemitOf(d: CashDay): number {
  return d.toRemit ?? Math.round((d.totals.total - d.cash.expenses - d.cash.supplierPaid) * 100) / 100;
}

/** Les lignes de l'arrêt, dans l'ordre : [libellé, montant, style] */
export function closingLines(d: CashDay): { label: string; amount: number; kind: "main" | "sub" | "plus" | "minus" | "total" }[] {
  const lines: { label: string; amount: number; kind: "main" | "sub" | "plus" | "minus" | "total" }[] = [{ label: "Ventes encaissées", amount: d.totals.sales, kind: "main" }];
  const esp = d.byMethod.find((l) => l.method === "ESPECES");
  lines.push({ label: "dont espèces", amount: esp?.sales ?? 0, kind: "sub" });
  const others = d.byMethod.filter((l) => l.method !== "ESPECES");
  if (!others.length) lines.push({ label: "dont mobile money", amount: 0, kind: "sub" });
  for (const l of others) lines.push({ label: `dont ${paymentLabel(l.method).toLowerCase()}`, amount: l.sales, kind: "sub" });
  lines.push({ label: "+ Crédits payés", amount: d.totals.debts, kind: "plus" });
  lines.push({ label: "+ Avoirs déposés", amount: d.totals.deposits, kind: "plus" });
  if (d.totals.refunds > 0) lines.push({ label: "− Avoirs rendus", amount: d.totals.refunds, kind: "minus" });
  if ((d.totals.returns ?? 0) > 0) lines.push({ label: "− Retours remboursés", amount: d.totals.returns!, kind: "minus" });
  lines.push({ label: "− Dépenses", amount: d.cash.expenses, kind: "minus" });
  if (d.cash.supplierPaid > 0) lines.push({ label: "− Fournisseurs payés en espèces", amount: d.cash.supplierPaid, kind: "minus" });
  lines.push({ label: "MONTANT À REMETTRE", amount: toRemitOf(d), kind: "total" });
  return lines;
}

/** Texte de l'arrêt, à coller dans un message au patron. */
export function closingText(company: Company, v: ClosingView): string {
  const money = (n: number) => formatCurrency(n, company.currency || "XOF");
  const toRemit = toRemitOf(v.data);
  const out = [`Arrêt de caisse du ${formatDate(v.day)} — ${company.name}`];
  if (v.period) out.push(`Période : ${periodText(v.period)}`);
  for (const l of closingLines(v.data)) out.push(`${l.kind === "sub" ? "   " : ""}${l.label} : ${money(l.amount)}`);
  if (v.remitted != null) {
    const diff = v.remitted - toRemit;
    out.push(`Montant remis au patron : ${money(v.remitted)}`);
    out.push(Math.abs(diff) < 0.005 ? "Écart : aucun (caisse juste)" : `Écart : ${diff < 0 ? "manque" : "surplus"} de ${money(Math.abs(diff))}`);
  }
  out.push(`Pour information : ventes à crédit du jour ${money(v.data.creditSales ?? 0)}`);
  if (v.data.avoirUsed > 0) out.push(`Ventes payées avec un avoir : ${money(v.data.avoirUsed)}`);
  if (v.note) out.push(`Remarque : ${v.note}`);
  if (v.userName) out.push(`Arrêté par ${v.userName}${v.createdAt ? ` le ${formatDateTime(v.createdAt)}` : ""}`);
  return out.join("\n");
}

/** Arrêt de caisse imprimé (ticket 80 mm). */
export function printClosing(company: Company, v: ClosingView) {
  const money = (n: number) => esc(formatCurrency(n, company.currency || "XOF"));
  const toRemit = toRemitOf(v.data);
  const rows = closingLines(v.data)
    .map((l) =>
      l.kind === "total"
        ? `<div class="sep"></div><div class="row big"><span>${esc(l.label)}</span><span>${money(l.amount)}</span></div>`
        : `<div class="row${l.kind === "main" ? " b" : ""}"${l.kind === "sub" ? ' style="padding-left:10px"' : ""}><span>${esc(l.label)}</span><span>${money(l.amount)}</span></div>`
    )
    .join("");
  const counts = DENOMINATIONS.filter((d) => (v.counts?.[d.key] ?? 0) > 0)
    .map((d) => `<div class="row"><span>${d.kind} ${d.value.toLocaleString("fr-FR")} x ${v.counts![d.key]}</span><span>${money(d.value * v.counts![d.key])}</span></div>`)
    .join("");
  const diff = v.remitted != null ? Math.round((v.remitted - toRemit) * 100) / 100 : null;
  printHtml(
    ticket(
      company,
      "ARRÊT DE CAISSE",
      `<div>Arrêt du ${esc(formatDate(v.day))}</div>
  ${v.period ? `<div>Période : ${esc(periodText(v.period))}</div>` : ""}
  ${v.userName ? `<div>Arrêté par ${esc(v.userName)}${v.createdAt ? ` le ${esc(formatDateTime(v.createdAt))}` : ""}</div>` : ""}
  <div class="sep"></div>
  ${rows}
  <div>Pour information : ventes à crédit du jour ${money(v.data.creditSales ?? 0)}</div>
  ${v.data.avoirUsed > 0 ? `<div>Ventes payées avec un avoir : ${money(v.data.avoirUsed)}</div>` : ""}
  <div class="sep"></div>
  <div class="b">REMISE AU PATRON</div>
  ${counts ? `<div>Billets et pièces comptés :</div>${counts}` : ""}
  <div class="row b"><span>Montant remis</span><span>${v.remitted != null ? money(v.remitted) : "______________"}</span></div>
  ${diff != null ? `<div class="row big"><span>${Math.abs(diff) < 0.005 ? "ÉCART" : diff < 0 ? "MANQUE" : "SURPLUS"}</span><span>${money(Math.abs(diff))}</span></div>` : ""}
  ${v.note ? `<div class="sep"></div><div>Remarque : ${esc(v.note)}</div>` : ""}
  <div class="sign"><span>Caissier</span><span>Patron</span></div>`
    )
  );
}

/** Vue d'un arrêt enregistré (historique, réimpression). */
export function closingView(c: CashClosing): ClosingView | null {
  if (!c.details) return null;
  return {
    day: c.createdAt,
    period: { from: c.dayStart, to: c.dayEnd },
    data: c.details,
    remitted: c.countedCash,
    counts: c.counts,
    note: c.note,
    userName: c.userName,
    createdAt: c.createdAt,
  };
}
