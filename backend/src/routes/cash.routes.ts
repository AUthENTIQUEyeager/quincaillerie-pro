import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireCompany, requireRole } from "../middleware/auth";
import { asyncHandler, AppError } from "../middleware/errorHandler";
import { computeCashDay, parseDayRange } from "../lib/cashDay";

// Cash remis (argent entré dans la caisse) et arrêts de compte (comptage des billets).
const router = Router();
router.use(requireAuth, requireCompany);

// Valeurs des billets et pièces (F CFA). « b » = billet, « p » = pièce.
export const DENOMINATIONS: Record<string, number> = {
  b10000: 10000, b5000: 5000, b2000: 2000, b1000: 1000, b500: 500,
  p500: 500, p250: 250, p200: 200, p100: 100, p50: 50, p25: 25, p10: 10, p5: 5,
};

router.get(
  "/day",
  asyncHandler(async (req, res) => {
    const range = parseDayRange(req.query.from, req.query.to);
    if (!range) throw new AppError("Période invalide.", 400);
    const companyId = req.auth!.companyId!;
    const [day, closings] = await Promise.all([
      computeCashDay(companyId, range.start, range.end),
      prisma.cashClosing.findMany({
        where: { companyId, dayStart: { gte: range.start, lt: range.end } },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    res.json({ ...day, closings: closings.map(publicClosing) });
  })
);

// ---------------------------------------------------------------------------------------------
// Compte en cours : tout ce qui s'est passé depuis le dernier arrêt de compte. Quand le gérant
// confirme l'arrêt, l'heure est enregistrée : ce qui est vendu ensuite va dans le compte suivant.
// ---------------------------------------------------------------------------------------------
async function accountStart(companyId: string, fallback: unknown) {
  const [company, last] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { cashClosedAt: true } }),
    prisma.cashClosing.findFirst({ where: { companyId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  // Avant cette version, les arrêts n'avaient pas d'heure de coupure : on part de l'heure du dernier arrêt,
  // sinon du début de la journée (envoyé par le navigateur).
  const fb = new Date(String(fallback));
  const since = company?.cashClosedAt ?? last?.createdAt ?? (isNaN(fb.getTime()) ? new Date(new Date().setHours(0, 0, 0, 0)) : fb);
  return { since, locked: company?.cashClosedAt ?? null };
}

router.get(
  "/current",
  asyncHandler(async (req, res) => {
    const companyId = req.auth!.companyId!;
    const { since } = await accountStart(companyId, req.query.dayStart);
    const now = new Date();
    const [day, closings] = await Promise.all([
      computeCashDay(companyId, since, now),
      prisma.cashClosing.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 5 }),
    ]);
    res.json({ ...day, since, now, closings: closings.map(publicClosing) });
  })
);

const closingSchema = z.object({
  // Début du compte affiché au gérant : refusé si un autre arrêt a été fait entre-temps
  since: z.string(),
  dayStart: z.string().optional(),
  // Montant remis au patron (tous modes). Facultatif si les billets ont été comptés.
  remitted: z.number().min(0).max(1e12).optional().nullable(),
  // Comptage des billets et pièces (facultatif)
  counts: z.record(z.string(), z.number().int().min(0).max(100000)).default({}),
  note: z.string().trim().max(500).optional().nullable(),
});

router.post(
  "/closings",
  // Seuls le gérant et le propriétaire arrêtent le compte
  requireRole("PROPRIETAIRE", "GERANT"),
  asyncHandler(async (req, res) => {
    const data = closingSchema.parse(req.body);
    const counts: Record<string, number> = {};
    for (const [k, n] of Object.entries(data.counts)) {
      if (!(k in DENOMINATIONS)) throw new AppError(`Valeur de billet inconnue : ${k}.`, 400);
      if (n > 0) counts[k] = n;
    }
    if (data.remitted == null && !Object.keys(counts).length) throw new AppError("Saisissez le montant remis au patron.", 400);
    const companyId = req.auth!.companyId!;
    const { since, locked } = await accountStart(companyId, data.dayStart);
    if (Math.abs(since.getTime() - new Date(data.since).getTime()) > 1000) {
      throw new AppError("Un autre arrêt de compte vient d'être fait. Rechargez la page.", 409);
    }
    const end = new Date();
    // Les montants sont recalculés ici : le navigateur ne fait qu'envoyer le montant remis.
    const day = await computeCashDay(companyId, since, end);
    const billets = Object.entries(counts).reduce((s, [k, n]) => s + DENOMINATIONS[k] * n, 0);
    // Montant remis : saisi, sinon billets comptés + sommes reçues hors espèces (mobile money...)
    const nonCash = day.byMethod.filter((l) => l.method !== "ESPECES").reduce((s, l) => s + l.total, 0);
    const countedCash = Math.round((data.remitted ?? billets + nonCash) * 100) / 100;
    const me = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
    const closing = await prisma.$transaction(async (tx) => {
      // Heure de coupure : posée une seule fois (deux arrêts au même instant -> le second est refusé)
      const lock = await tx.company.updateMany({ where: { id: companyId, cashClosedAt: locked }, data: { cashClosedAt: end } });
      if (lock.count !== 1) throw new AppError("Un autre arrêt de compte vient d'être fait. Rechargez la page.", 409);
      return tx.cashClosing.create({
        data: {
          companyId,
          dayStart: since,
          dayEnd: end,
          userId: req.auth!.userId,
          userName: me?.name ?? "—",
          counts: JSON.stringify(counts),
          countedCash,
          // Arrêt « remise au patron » : attendu = montant à remettre, compté = montant remis
          expectedCash: day.toRemit,
          difference: Math.round((countedCash - day.toRemit) * 100) / 100,
          totalCollected: day.totals.total,
          details: JSON.stringify(day),
          note: data.note || null,
        },
      });
    });
    res.status(201).json(publicClosing(closing));
  })
);

// Historique des arrêts (comptabilité)
router.get(
  "/closings",
  asyncHandler(async (req, res) => {
    const { from, to } = req.query as Record<string, string>;
    const where: any = { companyId: req.auth!.companyId! };
    if (from || to) {
      where.dayStart = {};
      if (from) where.dayStart.gte = new Date(from);
      if (to) where.dayStart.lt = new Date(to);
    }
    const closings = await prisma.cashClosing.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    res.json(closings.map(publicClosing));
  })
);

function publicClosing(c: any) {
  return { ...c, counts: safeJson(c.counts, {}), details: safeJson(c.details, null) };
}
function safeJson(s: string, fallback: any) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

export default router;
