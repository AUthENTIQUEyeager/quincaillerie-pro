import { prisma } from "./prisma";

// ---------------------------------------------------------------------------------------------
// Cash remis : tout l'argent entré dans la caisse sur une période (en général une journée),
// par mode de paiement et par origine : ventes, crédits payés, avoirs déposés (moins les avoirs
// rendus). Le paiement d'une vente avec un avoir n'est PAS compté : l'argent est déjà entré le
// jour du dépôt.
// ---------------------------------------------------------------------------------------------

export const METHOD_ORDER = ["ESPECES", "MOBILE_MONEY", "VIREMENT", "CARTE"];

export interface CashLine {
  method: string;
  sales: number; // payé au moment des ventes
  debts: number; // crédits clients payés
  deposits: number; // avoirs déposés
  refunds: number; // avoirs rendus aux clients (sortie)
  returns: number; // produits rapportés remboursés en argent (sortie)
  total: number; // sales + debts + deposits - refunds - returns
}

export interface CashDay {
  byMethod: CashLine[];
  totals: Omit<CashLine, "method">;
  avoirUsed: number; // ventes payées avec un avoir (pour information)
  exchangeUsed: number; // ventes payées avec des produits rapportés (échange, pour information)
  salesCount: number;
  // Ventes à crédit du jour (non encaissées) : pour information
  creditSales: number;
  // Montant à remettre au patron : tout l'argent entré - dépenses - fournisseurs payés en espèces
  toRemit: number;
  // Espèces : ce qui doit physiquement se trouver dans la caisse
  cash: { received: number; expenses: number; supplierPaid: number; refunds: number; returns: number; expected: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// Un paiement client créé dans la même transaction que la vente est un paiement « à la vente »
// (déjà compté avec la vente), pas un règlement de crédit.
const SAME_TX_MS = 5000;

export async function computeCashDay(companyId: string, start: Date, end: Date): Promise<CashDay> {
  const range = { gte: start, lt: end };
  const [salePayments, legacy, custPayments, deposits, expenses, supPayments, daySales, returns] = await Promise.all([
    prisma.salePayment.findMany({
      where: { companyId, sale: { type: "VENTE", status: "VALIDEE" }, createdAt: range },
      select: { method: true, amount: true },
    }),
    // Anciennes ventes sans détail de paiement : un seul montant et un seul mode
    prisma.sale.findMany({
      where: { companyId, type: "VENTE", status: "VALIDEE", createdAt: range, salePayments: { none: {} }, paidAmount: { gt: 0 } },
      select: { paymentMethod: true, paidAmount: true },
    }),
    prisma.customerPayment.findMany({
      where: { customer: { companyId }, createdAt: range },
      select: { amount: true, method: true, createdAt: true, sale: { select: { createdAt: true } } },
    }),
    prisma.customerDeposit.findMany({ where: { companyId, createdAt: range }, select: { type: true, amount: true, method: true } }),
    prisma.expense.aggregate({ where: { companyId, createdAt: range }, _sum: { amount: true } }),
    prisma.supplierPayment.findMany({ where: { supplier: { companyId }, createdAt: range, method: "ESPECES" }, select: { amount: true } }),
    prisma.sale.findMany({ where: { companyId, type: "VENTE", status: "VALIDEE", createdAt: range }, select: { totalAmount: true, paidAmount: true } }),
    // Produits rapportés remboursés en argent (le jour du remboursement)
    prisma.saleReturn.findMany({ where: { companyId, settledAt: range, refunded: { gt: 0 } }, select: { refunded: true, refundMethod: true } }),
  ]);

  const lines = new Map<string, CashLine>();
  const line = (method: string) => {
    let l = lines.get(method);
    if (!l) {
      l = { method, sales: 0, debts: 0, deposits: 0, refunds: 0, returns: 0, total: 0 };
      lines.set(method, l);
    }
    return l;
  };

  let avoirUsed = 0;
  let exchangeUsed = 0;
  for (const p of salePayments) {
    // Avoir et échange : pas d'argent entré ce jour (déjà entré au dépôt / à la vente d'origine)
    if (p.method === "AVOIR") avoirUsed += p.amount;
    else if (p.method === "ECHANGE") exchangeUsed += p.amount;
    else line(p.method).sales += p.amount;
  }
  for (const s of legacy) line(s.paymentMethod).sales += s.paidAmount;
  for (const p of custPayments) {
    if (p.method === "AVOIR" || p.method === "ECHANGE") continue;
    const atSale = p.sale && Math.abs(p.createdAt.getTime() - p.sale.createdAt.getTime()) < SAME_TX_MS;
    if (!atSale) line(p.method).debts += p.amount;
  }
  let cashRefunds = 0;
  for (const d of deposits) {
    const m = d.method || "ESPECES";
    if (d.type === "DEPOT") line(m).deposits += d.amount;
    if (d.type === "REMBOURSEMENT") {
      line(m).refunds += d.amount;
      if (m === "ESPECES") cashRefunds += d.amount;
    }
  }

  let cashReturns = 0;
  for (const r of returns) {
    const m = r.refundMethod || "ESPECES";
    line(m).returns += r.refunded;
    if (m === "ESPECES") cashReturns += r.refunded;
  }

  const byMethod = [...lines.values()]
    .map((l) => ({ ...l, sales: r2(l.sales), debts: r2(l.debts), deposits: r2(l.deposits), refunds: r2(l.refunds), returns: r2(l.returns), total: r2(l.sales + l.debts + l.deposits - l.refunds - l.returns) }))
    .sort((a, b) => {
      const ia = METHOD_ORDER.indexOf(a.method);
      const ib = METHOD_ORDER.indexOf(b.method);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  const sum = (k: keyof Omit<CashLine, "method">) => r2(byMethod.reduce((s, l) => s + l[k], 0));
  const totals = { sales: sum("sales"), debts: sum("debts"), deposits: sum("deposits"), refunds: sum("refunds"), returns: sum("returns"), total: sum("total") };

  // Espèces attendues : espèces reçues - dépenses - fournisseurs payés en espèces - avoirs rendus en espèces
  const esp = byMethod.find((l) => l.method === "ESPECES");
  const received = esp ? r2(esp.sales + esp.debts + esp.deposits) : 0;
  const expensesTotal = r2(expenses._sum.amount ?? 0);
  const supplierPaid = r2(supPayments.reduce((s, p) => s + p.amount, 0));
  return {
    byMethod,
    totals,
    avoirUsed: r2(avoirUsed),
    exchangeUsed: r2(exchangeUsed),
    salesCount: daySales.length,
    creditSales: r2(daySales.reduce((s, x) => s + Math.max(x.totalAmount - x.paidAmount, 0), 0)),
    toRemit: r2(totals.total - expensesTotal - supplierPaid),
    cash: {
      received,
      expenses: expensesTotal,
      supplierPaid,
      refunds: r2(cashRefunds),
      returns: r2(cashReturns),
      expected: r2(received - expensesTotal - supplierPaid - cashRefunds - cashReturns),
    },
  };
}

/** Période envoyée par le navigateur (début et fin de SA journée locale), au plus 3 jours. */
export function parseDayRange(from: unknown, to: unknown): { start: Date; end: Date } | null {
  const start = new Date(String(from));
  const end = new Date(String(to));
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start || end.getTime() - start.getTime() > 3 * 24 * 3600 * 1000) return null;
  return { start, end };
}
