import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireCompany, requireRole } from "../middleware/auth";
import { asyncHandler, AppError } from "../middleware/errorHandler";

// Documents commerciaux libres (bordereau de livraison, facture proforma, facture définitive).
// Ils n'ont AUCUN effet sur le stock, les prix, les ventes ou la comptabilité.
const router = Router();
router.use(requireAuth, requireCompany, requireRole("PROPRIETAIRE", "GERANT", "CAISSIER", "COMPTABLE"));

const TYPES = ["BORDEREAU", "PROFORMA", "DEFINITIVE"] as const;
const COUNTER_FIELD = { BORDEREAU: "bordereauCounter", PROFORMA: "proformaCounter", DEFINITIVE: "definitiveCounter" } as const;

function companyId(req: any): string {
  const id = req.auth.companyId;
  if (!id) throw new AppError("Aucune entreprise associée.", 404);
  return id;
}

const round = (n: number) => Math.round(n * 100) / 100;

const lineSchema = z.object({
  designation: z.string().trim().min(1).max(200),
  quantity: z.number().positive().max(1e9),
  unit: z.string().trim().max(30).optional().default(""),
  unitPrice: z.number().min(0).max(1e12).optional().default(0),
  observation: z.string().trim().max(200).optional().default(""),
});

const createSchema = z.object({
  type: z.enum(TYPES),
  docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  clientName: z.string().trim().min(1).max(200),
  subject: z.string().trim().max(300).optional().default(""),
  lines: z.array(lineSchema).min(1).max(200),
});

function parseDoc(d: any) {
  let lines: unknown = [];
  try {
    lines = JSON.parse(d.lines);
  } catch {
    lines = [];
  }
  return { ...d, lines };
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { type, q } = req.query as Record<string, string>;
    const where: any = { companyId: companyId(req) };
    if (type && (TYPES as readonly string[]).includes(type)) where.type = type;
    if (q?.trim()) where.OR = [{ clientName: { contains: q.trim() } }, { number: { contains: q.trim() } }, { subject: { contains: q.trim() } }];
    const docs = await prisma.businessDocument.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    res.json(docs.map(parseDoc));
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const doc = await prisma.businessDocument.findFirst({ where: { id: req.params.id, companyId: companyId(req) } });
    if (!doc) throw new AppError("Document introuvable.", 404);
    res.json(parseDoc(doc));
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    const cid = companyId(req);
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });

    const lines = data.lines.map((l) => ({
      designation: l.designation,
      quantity: l.quantity,
      unit: l.unit,
      unitPrice: data.type === "BORDEREAU" ? 0 : l.unitPrice,
      total: data.type === "BORDEREAU" ? 0 : round(l.quantity * l.unitPrice),
      observation: data.type === "BORDEREAU" ? l.observation : "",
    }));
    const totalAmount = round(lines.reduce((s, l) => s + l.total, 0));
    const date = new Date(`${data.docDate}T12:00:00.000Z`);
    if (isNaN(date.getTime())) throw new AppError("Date invalide.", 400);

    const doc = await prisma.$transaction(async (tx) => {
      // Incrément atomique : deux personnes qui créent un document en même temps ne reçoivent jamais le même numéro.
      const field = COUNTER_FIELD[data.type];
      const company = await tx.company.update({ where: { id: cid }, data: { [field]: { increment: 1 } }, select: { [field]: true } as any });
      const seq = (company as any)[field] as number;
      const number = `${String(seq).padStart(5, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
      return tx.businessDocument.create({
        data: {
          companyId: cid,
          type: data.type,
          seq,
          number,
          docDate: date,
          clientName: data.clientName,
          subject: data.subject || null,
          lines: JSON.stringify(lines),
          totalAmount,
          createdById: req.auth!.userId,
          createdByName: user?.name ?? null,
        },
      });
    });
    res.status(201).json(parseDoc(doc));
  })
);

router.delete(
  "/:id",
  requireRole("PROPRIETAIRE", "GERANT"),
  asyncHandler(async (req, res) => {
    const doc = await prisma.businessDocument.findFirst({ where: { id: req.params.id, companyId: companyId(req) } });
    if (!doc) throw new AppError("Document introuvable.", 404);
    await prisma.businessDocument.delete({ where: { id: doc.id } });
    res.status(204).send();
  })
);

export default router;
