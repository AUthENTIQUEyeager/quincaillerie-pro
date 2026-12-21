import { computeCashDay } from "../lib/cashDay";
import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth, requireCompany, requireRole } from "../middleware/auth";
import { asyncHandler, AppError } from "../middleware/errorHandler";

const router = Router();
router.use(requireAuth, requireCompany);

function companyFilter(req: any) {
  return req.auth.role === "SUPER_ADMIN" ? undefined : req.auth.companyId ?? undefined;
}

router.get(
  "/summary",
  requireRole("PROPRIETAIRE", "GERANT", "COMPTABLE"),
  asyncHandler(async (req, res) => {
    const companyId = companyFilter(req);
    const { from, to } = req.query as Record<string, string>;
    const dateFilter: any = {};
    if (from) dateFilter.gte = new Date(from);
    if (to) dateFilter.lte = new Date(to);

    const saleWhere: any = { status: "VALIDEE", type: "VENTE" };
    if (companyId) saleWhere.companyId = companyId;
    if (from || to) saleWhere.createdAt = dateFilter;

    const purchaseWhere: any = { companyId };
    if (from || to) purchaseWhere.createdAt = dateFilter;

    const expenseWhere: any = { companyId };
    if (from || to) expenseWhere.createdAt = dateFilter;

    const [sales, purchases, expensesByCategory, salesTotal, purchasesTotal, expensesTotal] = await Promise.all([
      prisma.sale.findMany({ where: saleWhere, select: { id: true, number: true, totalAmount: true, createdAt: true } }),
      prisma.purchase.findMany({ where: purchaseWhere, select: { id: true, number: true, totalAmount: true, createdAt: true } }),
      prisma.expense.groupBy({ by: ["category"], where: expenseWhere, _sum: { amount: true } }),
      prisma.sale.aggregate({ where: saleWhere, _sum: { totalAmount: true } }),
      prisma.purchase.aggregate({ where: purchaseWhere, _sum: { totalAmount: true } }),
      prisma.expense.aggregate({ where: expenseWhere, _sum: { amount: true } }),
    ]);

    // Encaissements par mode de paiement (ventes validées de la période)
    const [paymentRows, legacyRows] = await Promise.all([
      prisma.salePayment.groupBy({ by: ["method"], where: { sale: saleWhere }, _sum: { amount: true } }),
      // Anciennes ventes (avant le paiement multi-modes) : un seul mode, non détaillé
      prisma.sale.groupBy({
        by: ["paymentMethod"],
        where: { ...saleWhere, salePayments: { none: {} }, paidAmount: { gt: 0 } },
        _sum: { paidAmount: true },
      }),
    ]);
    const byMethod = new Map<string, number>();
    for (const r of paymentRows) byMethod.set(r.method, (byMethod.get(r.method) || 0) + (r._sum.amount || 0));
    for (const r of legacyRows) byMethod.set(r.paymentMethod, (byMethod.get(r.paymentMethod) || 0) + (r._sum.paidAmount || 0));
    const paymentsByMethod = [...byMethod.entries()].map(([method, total]) => ({ method, total })).sort((a, b) => b.total - a.total);

    const revenue = salesTotal._sum.totalAmount || 0;
    const purchasesSum = purchasesTotal._sum.totalAmount || 0;
    const expensesSum = expensesTotal._sum.amount || 0;

    res.json({
      revenue,
      purchases: purchasesSum,
      expenses: expensesSum,
      profit: revenue - purchasesSum - expensesSum,
      expensesByCategory: expensesByCategory.map((e) => ({ category: e.category, total: e._sum.amount })),
      paymentsByMethod,
      sales,
      purchaseList: purchases,
    });
  })
);

// ---------------------------------------------------------------------------------------------
// DETTES : qui doit combien à l'entreprise (clients) et à qui l'entreprise doit (fournisseurs)
// ---------------------------------------------------------------------------------------------
router.get(
  "/debts",
  requireRole("PROPRIETAIRE", "GERANT", "COMPTABLE"),
  asyncHandler(async (req, res) => {
    const companyId = companyFilter(req);
    const [customers, suppliers] = await Promise.all([
      prisma.customer.findMany({
        where: { companyId, balance: { gt: 0.005 } },
        select: { id: true, name: true, phone: true, balance: true },
        orderBy: { balance: "desc" },
      }),
      prisma.supplier.findMany({
        where: { companyId, balance: { gt: 0.005 } },
        select: { id: true, name: true, phone: true, balance: true },
        orderBy: { balance: "desc" },
      }),
    ]);

    // Ancienneté : date de la plus ancienne vente non soldée, et du dernier paiement reçu / effectué
    const customerIds = customers.map((c) => c.id);
    const supplierIds = suppliers.map((s) => s.id);
    const [unpaidSales, custPayments, supPayments, purchasesUnpaid] = await Promise.all([
      prisma.sale.findMany({
        where: { companyId, customerId: { in: customerIds }, type: "VENTE", status: "VALIDEE" },
        select: { customerId: true, createdAt: true, totalAmount: true, paidAmount: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.customerPayment.groupBy({ by: ["customerId"], where: { customerId: { in: customerIds } }, _max: { createdAt: true } }),
      prisma.supplierPayment.groupBy({ by: ["supplierId"], where: { supplierId: { in: supplierIds } }, _max: { createdAt: true } }),
      prisma.purchase.findMany({
        where: { companyId, supplierId: { in: supplierIds } },
        select: { supplierId: true, createdAt: true, totalAmount: true, paidAmount: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    const oldestSale = new Map<string, Date>();
    for (const s of unpaidSales) {
      if (s.customerId && s.totalAmount - s.paidAmount > 0.005 && !oldestSale.has(s.customerId)) oldestSale.set(s.customerId, s.createdAt);
    }
    const oldestPurchase = new Map<string, Date>();
    for (const p of purchasesUnpaid) {
      if (p.supplierId && p.totalAmount - p.paidAmount > 0.005 && !oldestPurchase.has(p.supplierId)) oldestPurchase.set(p.supplierId, p.createdAt);
    }
    const lastCust = new Map(custPayments.map((r) => [r.customerId, r._max.createdAt] as [string, Date | null]));
    const lastSup = new Map(supPayments.map((r) => [r.supplierId, r._max.createdAt] as [string, Date | null]));

    res.json({
      customers: customers.map((c) => ({ ...c, since: oldestSale.get(c.id) ?? null, lastPaymentAt: lastCust.get(c.id) ?? null })),
      suppliers: suppliers.map((s) => ({ ...s, since: oldestPurchase.get(s.id) ?? null, lastPaymentAt: lastSup.get(s.id) ?? null })),
      totalCustomers: customers.reduce((sum, c) => sum + c.balance, 0),
      totalSuppliers: suppliers.reduce((sum, s) => sum + s.balance, 0),
    });
  })
);

// ---------------------------------------------------------------------------------------------
// JOURNAL DU JOUR : tout ce qui s'est passé sur une journée (le client envoie le début et la fin
// de SA journée locale en ISO, pour éviter tout décalage d'heure).
// ---------------------------------------------------------------------------------------------
router.get(
  "/daily",
  requireRole("PROPRIETAIRE", "GERANT", "COMPTABLE"),
  asyncHandler(async (req, res) => {
    const companyId = companyFilter(req);
    const { from, to } = req.query as Record<string, string>;
    const start = new Date(from);
    const end = new Date(to);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start || end.getTime() - start.getTime() > 3 * 24 * 3600 * 1000) {
      throw new AppError("Période invalide.", 400);
    }
    const range = { gte: start, lt: end };

    const [sales, purchases, expenses, custPayments, supPayments, deliveries] = await Promise.all([
      prisma.sale.findMany({
        where: { companyId, createdAt: range },
        orderBy: { createdAt: "asc" },
        select: {
          id: true, number: true, deliveryNumber: true, type: true, status: true, totalAmount: true, paidAmount: true, createdAt: true,
          customer: { select: { name: true } }, user: { select: { name: true } },
          items: { select: { quantity: true, unit: true, pieceLength: true, product: { select: { name: true } } } },
        },
      }),
      prisma.purchase.findMany({
        where: { companyId, createdAt: range },
        orderBy: { createdAt: "asc" },
        select: { id: true, number: true, totalAmount: true, paidAmount: true, createdAt: true, supplier: { select: { name: true } } },
      }),
      prisma.expense.findMany({ where: { companyId, createdAt: range }, orderBy: { createdAt: "asc" } }),
      prisma.customerPayment.findMany({
        where: { customer: { companyId }, createdAt: range },
        orderBy: { createdAt: "asc" },
        select: { id: true, amount: true, method: true, createdAt: true, customer: { select: { name: true } }, sale: { select: { createdAt: true } } },
      }),
      prisma.supplierPayment.findMany({
        where: { supplier: { companyId }, createdAt: range },
        orderBy: { createdAt: "asc" },
        select: { id: true, amount: true, method: true, createdAt: true, purchaseId: true, supplier: { select: { name: true } } },
      }),
      prisma.delivery.findMany({
        where: { companyId, createdAt: range },
        orderBy: { createdAt: "asc" },
        select: { id: true, userName: true, createdAt: true, sale: { select: { number: true, deliveryNumber: true } }, lines: { select: { quantity: true } } },
      }),
    ]);

    // Argent entré (cash remis) : ventes, crédits payés, avoirs déposés - avoirs rendus
    const [cashDay, depositMoves] = await Promise.all([
      computeCashDay(companyId, start, end),
      prisma.customerDeposit.findMany({
        where: { companyId, createdAt: range, type: { in: ["DEPOT", "REMBOURSEMENT"] } },
        orderBy: { createdAt: "asc" },
        include: { customer: { select: { name: true } } },
      }),
    ]);
    // Règlements de crédit uniquement (un paiement fait au moment de la vente est déjà dans la vente)
    const debtPayments = custPayments.filter((p) => p.method !== "AVOIR" && p.method !== "ECHANGE" && !(p.sale && Math.abs(p.createdAt.getTime() - p.sale.createdAt.getTime()) < 5000));

    const valid = sales.filter((s) => s.type === "VENTE" && s.status === "VALIDEE");
    const revenue = valid.reduce((s, x) => s + x.totalAmount, 0);

    const newCustomerDebt = valid.reduce((s, x) => s + Math.max(x.totalAmount - x.paidAmount, 0), 0);
    const purchasesTotal = purchases.reduce((s, p) => s + p.totalAmount, 0);
    const expensesTotal = expenses.reduce((s, e) => s + e.amount, 0);
    const supplierPaid = supPayments.reduce((s, p) => s + p.amount, 0);

    // Totaux par caissier
    const byUser = new Map<string, { count: number; total: number; unpaid: number }>();
    for (const s of valid) {
      const k = s.user?.name ?? "—";
      const cur = byUser.get(k) ?? { count: 0, total: 0, unpaid: 0 };
      cur.count += 1;
      cur.total += s.totalAmount;
      cur.unpaid += Math.max(s.totalAmount - s.paidAmount, 0);
      byUser.set(k, cur);
    }

    res.json({
      totals: {
        salesCount: valid.length,
        revenue,
        cancelledCount: sales.filter((s) => s.type === "VENTE" && s.status !== "VALIDEE").length,
        quotesCount: sales.filter((s) => s.type === "DEVIS").length,
        collectedOnSales: cashDay.totals.sales,
        newCustomerDebt,
        debtCollected: cashDay.totals.debts,
        depositsIn: cashDay.totals.deposits,
        depositsRefunded: cashDay.totals.refunds,
        returnsRefunded: cashDay.totals.returns,
        paidByExchange: cashDay.exchangeUsed,
        paidByAvoir: cashDay.avoirUsed,
        totalCollected: cashDay.totals.total,
        purchases: purchasesTotal,
        supplierPaid,
        expenses: expensesTotal,
        cashBalance: cashDay.cash.expected,
        result: revenue - purchasesTotal - expensesTotal,
      },
      collectedByMethod: cashDay.byMethod.map((l) => ({ method: l.method, total: l.total })),
      byUser: [...byUser.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.total - a.total),
      sales: sales.map((s) => ({
        id: s.id, number: s.number, deliveryNumber: s.deliveryNumber, type: s.type, status: s.status, time: s.createdAt,
        customer: s.customer?.name ?? null, cashier: s.user?.name ?? null, total: s.totalAmount, paid: s.paidAmount,
        items: s.items.map((i) =>
          (i.pieceLength
            ? `${i.quantity} feuille${i.quantity > 1 ? "s" : ""} de ${i.pieceLength} m ${i.product?.name ?? ""}`
            : `${i.quantity} ${i.unit || ""} ${i.product?.name ?? ""}`
          ).replace(/\s+/g, " ").trim()
        ),
      })),
      purchases: purchases.map((p) => ({ id: p.id, number: p.number, time: p.createdAt, supplier: p.supplier?.name ?? null, total: p.totalAmount, paid: p.paidAmount })),
      expenses: expenses.map((e) => ({ id: e.id, time: e.createdAt, category: e.category, label: e.label, amount: e.amount })),
      deposits: depositMoves.map((d) => ({ id: d.id, time: d.createdAt, customer: d.customer?.name ?? null, type: d.type, amount: d.amount, method: d.method })),
      customerPayments: debtPayments.map((p) => ({ id: p.id, time: p.createdAt, customer: p.customer?.name ?? null, amount: p.amount, method: p.method })),
      supplierPayments: supPayments.map((p) => ({ id: p.id, time: p.createdAt, supplier: p.supplier?.name ?? null, amount: p.amount, method: p.method })),
      deliveries: deliveries.map((d) => ({ id: d.id, time: d.createdAt, by: d.userName, saleNumber: d.sale.number, deliveryNumber: d.sale.deliveryNumber, lines: d.lines.length })),
    });
  })
);

// Rabais et ajustements de prix : rabais par produit, remises sur le total, majorations
// et ventes sous le prix minimum (avec le nom de qui les a autorisées).
router.get(
  "/adjustments",
  requireRole("PROPRIETAIRE", "GERANT", "COMPTABLE"),
  asyncHandler(async (req, res) => {
    const companyId = companyFilter(req);
    const { from, to } = req.query as Record<string, string>;
    const where: any = {
      status: "VALIDEE",
      type: "VENTE",
      OR: [
        { discount: { not: 0 } },
        { items: { some: { discount: { gt: 0 } } } },
        { items: { some: { priceDiscount: { gt: 0 } } } },
        { priceApprovedBy: { not: null } },
      ],
    };
    if (companyId) where.companyId = companyId;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }
    const sales = await prisma.sale.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true,
        number: true,
        createdAt: true,
        subtotal: true,
        discount: true,
        totalAmount: true,
        priceApprovedBy: true,
        customer: { select: { name: true, phone: true } },
        user: { select: { name: true } },
        items: {
          select: {
            quantity: true,
            unit: true,
            pieceLength: true,
            unitPrice: true,
            discount: true,
            priceDiscount: true,
            product: { select: { name: true, unit: true } },
          },
        },
      },
    });

    let lineDiscounts = 0;
    let priceDiscounts = 0;
    let totalDiscounts = 0;
    let markups = 0;
    const rows = sales.map((s) => {
      const itemDiscount = s.items.reduce((sum, it) => sum + it.discount, 0);
      const priceDiscount = s.items.reduce((sum, it) => sum + it.priceDiscount, 0);
      lineDiscounts += itemDiscount;
      priceDiscounts += priceDiscount;
      if (s.discount > 0) totalDiscounts += s.discount;
      else markups += -s.discount;
      return {
        id: s.id,
        number: s.number,
        createdAt: s.createdAt,
        customer: s.customer,
        seller: s.user?.name ?? null,
        priceApprovedBy: s.priceApprovedBy,
        normalTotal: s.subtotal + itemDiscount + priceDiscount,
        itemDiscount,
        priceDiscount,
        totalDiscount: s.discount,
        totalAmount: s.totalAmount,
        items: s.items
          .filter((it) => it.discount > 0 || it.priceDiscount > 0)
          .map((it) => ({
            name: it.product.name,
            quantity: it.quantity,
            unit: it.unit,
            product: { unit: it.product.unit },
            pieceLength: it.pieceLength,
            unitPrice: it.unitPrice,
            discount: it.discount,
            priceDiscount: it.priceDiscount,
          })),
      };
    });
    const round2 = (n: number) => Math.round(n * 100) / 100;
    res.json({
      lineDiscounts: round2(lineDiscounts),
      priceDiscounts: round2(priceDiscounts),
      totalDiscounts: round2(totalDiscounts),
      markups: round2(markups),
      belowMinimumCount: sales.filter((s) => s.priceApprovedBy).length,
      rows,
    });
  })
);

// ---------------------------------------------------------------------------------------------
// AVOIRS : argent déposé d'avance par les clients (la boutique le doit encore en marchandises)
// ---------------------------------------------------------------------------------------------
router.get(
  "/avoirs",
  requireRole("PROPRIETAIRE", "GERANT", "COMPTABLE"),
  asyncHandler(async (req, res) => {
    const companyId = companyFilter(req);
    const { from, to } = req.query as Record<string, string>;
    const createdAt: any = {};
    if (from) createdAt.gte = new Date(from);
    if (to) createdAt.lt = new Date(to);
    const [holders, moves] = await Promise.all([
      prisma.customer.findMany({
        where: { companyId, credit: { gt: 0.005 } },
        orderBy: { credit: "desc" },
        select: { id: true, name: true, phone: true, credit: true },
      }),
      prisma.customerDeposit.findMany({
        where: { companyId, ...(from || to ? { createdAt } : {}) },
        orderBy: { createdAt: "desc" },
        take: 500,
        include: { customer: { select: { name: true } } },
      }),
    ]);
    const sum = (t: string) => Math.round(moves.filter((m) => m.type === t).reduce((s, m) => s + m.amount, 0) * 100) / 100;
    res.json({
      totalHeld: Math.round(holders.reduce((s, c) => s + c.credit, 0) * 100) / 100,
      holders,
      period: { deposits: sum("DEPOT"), used: sum("UTILISATION"), refunded: sum("REMBOURSEMENT"), returned: sum("ANNULATION") },
      moves: moves.map((m) => ({ id: m.id, time: m.createdAt, customer: m.customer?.name ?? null, type: m.type, amount: m.amount, method: m.method, note: m.note, by: m.userName })),
    });
  })
);

export default router;
