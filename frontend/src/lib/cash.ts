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
  total: number;
}
export interface CashDay {
  byMethod: CashLine[];
  totals: Omit<CashLine, "method">;
  avoirUsed: number;
  salesCount: number;
  cash: { received: number; expenses: number; supplierPaid: number; refunds: number; expected: number };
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

/** Arrêt de compte imprimé : comptage des billets, espèces attendues, écart, autres modes. */
export function printClosing(company: Company, c: CashClosing) {
  const money = (n: number) => esc(formatCurrency(n, company.currency || "XOF"));
  const counts = DENOMINATIONS.filter((d) => (c.counts[d.key] ?? 0) > 0)
    .map((d) => `<div class="row"><span>${d.kind} ${d.value.toLocaleString("fr-FR")} x ${c.counts[d.key]}</span><span>${money(d.value * c.counts[d.key])}</span></div>`)
    .join("");
  const det = c.details;
  const methods = (det?.byMethod ?? []).map((l) => `<div class="row"><span>${esc(paymentLabel(l.method))}</span><span>${money(l.total)}</span></div>`).join("");
  const diff = c.difference;
  printHtml(
    ticket(
      company,
      "ARRÊT DE COMPTE",
      `<div>Journée du ${esc(formatDate(c.dayStart))}</div>
  <div>Arrêté le ${esc(formatDateTime(c.createdAt))} par ${esc(c.userName)}</div>
  <div class="sep"></div>
  <div class="b">CASH REMIS (tout l'argent entré)</div>
  ${methods || "<div>Aucun encaissement</div>"}
  <div class="row big"><span>TOTAL</span><span>${money(c.totalCollected)}</span></div>
  ${
    det
      ? `<div class="row"><span>dont ventes</span><span>${money(det.totals.sales)}</span></div>
  <div class="row"><span>dont crédits payés</span><span>${money(det.totals.debts)}</span></div>
  <div class="row"><span>dont avoirs déposés</span><span>${money(det.totals.deposits)}</span></div>
  ${det.totals.refunds > 0 ? `<div class="row"><span>moins avoirs rendus</span><span>- ${money(det.totals.refunds)}</span></div>` : ""}
  ${det.avoirUsed > 0 ? `<div class="row"><span>(ventes payées par avoir : ${money(det.avoirUsed)})</span></div>` : ""}`
      : ""
  }
  <div class="sep"></div>
  <div class="b">BILLETS ET PIÈCES COMPTÉS</div>
  ${counts || "<div>Aucun</div>"}
  <div class="row b"><span>Espèces comptées</span><span>${money(c.countedCash)}</span></div>
  ${
    det && (det.cash.expenses || det.cash.supplierPaid || det.cash.refunds)
      ? `<div class="row"><span>Espèces reçues</span><span>${money(det.cash.received)}</span></div>
  ${det.cash.expenses ? `<div class="row"><span>- Dépenses</span><span>${money(det.cash.expenses)}</span></div>` : ""}
  ${det.cash.supplierPaid ? `<div class="row"><span>- Fournisseurs (espèces)</span><span>${money(det.cash.supplierPaid)}</span></div>` : ""}
  ${det.cash.refunds ? `<div class="row"><span>- Avoirs rendus (espèces)</span><span>${money(det.cash.refunds)}</span></div>` : ""}`
      : ""
  }
  <div class="row b"><span>Espèces attendues</span><span>${money(c.expectedCash)}</span></div>
  <div class="row big"><span>${Math.abs(diff) < 0.005 ? "ÉCART" : diff < 0 ? "MANQUE" : "SURPLUS"}</span><span>${money(Math.abs(diff))}</span></div>
  ${c.note ? `<div class="sep"></div><div>Note : ${esc(c.note)}</div>` : ""}
  <div class="sign"><span>Caissier</span><span>Gérant</span></div>`
    )
  );
}
