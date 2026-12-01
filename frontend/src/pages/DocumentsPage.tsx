import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, Printer, Trash2, Search } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Label, Select } from "@/components/ui/input";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { printBusinessDocument, DOC_LABELS, formatDocDate, nf } from "@/lib/businessDocument";
import { numberToFrenchWords } from "@/lib/numberToWords";
import { formatCurrency } from "@/lib/utils";
import type { BusinessDocType, BusinessDocument, Company, Product } from "@/types";

// Documents libres : aucun lien avec le stock, les prix des produits ou les ventes.

interface EditLine {
  designation: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  observation: string;
}
const emptyLine = (): EditLine => ({ designation: "", quantity: "1", unit: "", unitPrice: "", observation: "" });

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const num = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));

// Champ « désignation » avec recherche dans les produits : on tape pour chercher, on choisit un produit,
// ou on laisse le texte libre (ex. « Cintrage »).
function DesignationField({ products, value, onText, onPick }: { products: Product[]; value: string; onText: (v: string) => void; onPick: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  const results = useMemo(() => {
    const s = value.trim().toLowerCase();
    if (!s) return [];
    return products.filter((p) => [p.name, p.sku, p.barcode, p.reference].some((v) => (v ?? "").toLowerCase().includes(s))).slice(0, 8);
  }, [products, value]);

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          className="pl-8"
          value={value}
          placeholder="Rechercher un produit ou écrire librement…"
          onChange={(e) => {
            onText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
        />
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border bg-card shadow-md">
          {results.map((p) => (
            <button
              key={p.id}
              type="button"
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-secondary"
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(p);
                setOpen(false);
              }}
            >
              <span className="truncate">{p.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{p.sku}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DocumentsPage() {
  const user = useAuthStore((s) => s.user);
  const currency = user?.company?.currency || "XOF";
  const canDelete = user?.role === "PROPRIETAIRE" || user?.role === "GERANT" || user?.role === "SUPER_ADMIN";
  const queryClient = useQueryClient();

  const [filter, setFilter] = useState<"" | BusinessDocType>("");
  const [search, setSearch] = useState("");
  const { data: docs, isLoading } = useQuery({
    queryKey: ["documents", filter, search],
    queryFn: async () => (await api.get<BusinessDocument[]>("/documents", { params: { type: filter || undefined, q: search || undefined } })).data,
  });
  const { data: products } = useQuery({ queryKey: ["products"], queryFn: async () => (await api.get<Product[]>("/products")).data });
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });

  // Éditeur
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<BusinessDocType>("PROFORMA");
  const [docDate, setDocDate] = useState(todayIso());
  const [clientName, setClientName] = useState("");
  const [subject, setSubject] = useState("");
  const [lines, setLines] = useState<EditLine[]>([emptyLine()]);
  const [printAfter, setPrintAfter] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BusinessDocument | null>(null);

  const priced = type !== "BORDEREAU";
  const parsed = lines.map((l) => ({ ...l, q: num(l.quantity), p: l.unitPrice.trim() === "" ? 0 : num(l.unitPrice) }));
  const lineTotal = (l: { q: number; p: number }) => (Number.isFinite(l.q) && Number.isFinite(l.p) ? Math.round(l.q * l.p * 100) / 100 : 0);
  const grandTotal = priced ? parsed.reduce((s, l) => s + lineTotal(l), 0) : 0;
  const valid =
    clientName.trim() !== "" &&
    parsed.length > 0 &&
    parsed.every((l) => l.designation.trim() !== "" && Number.isFinite(l.q) && l.q > 0 && Number.isFinite(l.p) && l.p >= 0);

  function openEditor(t: BusinessDocType, from?: BusinessDocument) {
    setType(t);
    setDocDate(todayIso());
    setClientName(from?.clientName ?? "");
    setSubject(from?.subject ?? "");
    setLines(
      from
        ? from.lines.map((l) => ({ designation: l.designation, quantity: String(l.quantity), unit: l.unit, unitPrice: l.unitPrice ? String(l.unitPrice) : "", observation: l.observation }))
        : [emptyLine()]
    );
    setOpen(true);
  }
  function updateLine(i: number, patch: Partial<EditLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  const create = useMutation({
    mutationFn: async () =>
      (
        await api.post<BusinessDocument>("/documents", {
          type,
          docDate,
          clientName: clientName.trim(),
          subject: subject.trim(),
          lines: parsed.map((l) => ({ designation: l.designation.trim(), quantity: l.q, unit: l.unit.trim(), unitPrice: l.p, observation: l.observation.trim() })),
        })
      ).data,
    onSuccess: async (doc) => {
      toast.success(`${DOC_LABELS[doc.type]} n° ${doc.number} enregistré`);
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      setOpen(false);
      if (printAfter) {
        const co = company ?? (await api.get<Company>("/settings")).data;
        printBusinessDocument(doc, co);
      }
    },
  });

  const remove = useMutation({
    mutationFn: async (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => {
      toast.success("Document supprimé");
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      setDeleteTarget(null);
    },
  });

  async function print(doc: BusinessDocument) {
    const co = company ?? (await api.get<Company>("/settings")).data;
    printBusinessDocument(doc, co);
  }

  return (
    <div>
      <PageHeader
        title="Bordereaux & factures"
        description="Bordereaux de livraison, factures proforma et factures définitives (sans effet sur le stock ni sur les prix)"
        actions={
          <>
            <Button onClick={() => openEditor("BORDEREAU")}>
              <Plus className="h-4 w-4" />
              Bordereau
            </Button>
            <Button onClick={() => openEditor("PROFORMA")}>
              <Plus className="h-4 w-4" />
              Proforma
            </Button>
            <Button onClick={() => openEditor("DEFINITIVE")}>
              <Plus className="h-4 w-4" />
              Facture définitive
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select className="w-52" value={filter} onChange={(e) => setFilter(e.target.value as "" | BusinessDocType)}>
          <option value="">Tous les documents</option>
          <option value="BORDEREAU">Bordereaux</option>
          <option value="PROFORMA">Proformas</option>
          <option value="DEFINITIVE">Factures définitives</option>
        </Select>
        <Input className="w-64" placeholder="Rechercher (client, numéro, objet)…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {isLoading ? null : !docs?.length ? (
        <EmptyState icon={FileText} title="Aucun document" description="Créez un bordereau, une proforma ou une facture définitive avec les boutons en haut." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>N°</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Objet</TableHead>
              <TableHead>Total</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {docs.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="text-muted-foreground">{formatDocDate(d.docDate)}</TableCell>
                <TableCell>
                  <Badge variant={d.type === "DEFINITIVE" ? "default" : "secondary"}>{DOC_LABELS[d.type]}</Badge>
                </TableCell>
                <TableCell className="font-mono text-xs">{d.number}</TableCell>
                <TableCell className="font-medium">{d.clientName}</TableCell>
                <TableCell className="max-w-xs truncate text-muted-foreground">{d.subject || "—"}</TableCell>
                <TableCell className="tabular-nums">{d.type === "BORDEREAU" ? "—" : formatCurrency(d.totalAmount, currency)}</TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => print(d)}>
                      <Printer className="h-4 w-4" />
                      Imprimer
                    </Button>
                    <Select
                      className="h-8 w-40 text-xs"
                      value=""
                      onChange={(e) => e.target.value && openEditor(e.target.value as BusinessDocType, d)}
                      aria-label="Dupliquer en"
                    >
                      <option value="">Dupliquer en…</option>
                      <option value="BORDEREAU">Bordereau</option>
                      <option value="PROFORMA">Proforma</option>
                      <option value="DEFINITIVE">Facture définitive</option>
                    </Select>
                    {canDelete && (
                      <Button size="icon" variant="ghost" onClick={() => setDeleteTarget(d)} aria-label="Supprimer">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={open} onOpenChange={(o) => !create.isPending && setOpen(o)}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nouveau document</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Type</Label>
                <Select value={type} onChange={(e) => setType(e.target.value as BusinessDocType)}>
                  <option value="BORDEREAU">Bordereau de livraison</option>
                  <option value="PROFORMA">Facture proforma</option>
                  <option value="DEFINITIVE">Facture définitive</option>
                </Select>
              </div>
              <div>
                <Label>Date</Label>
                <Input type="date" value={docDate} onChange={(e) => e.target.value && setDocDate(e.target.value)} />
              </div>
              <div>
                <Label>DOIT (client)</Label>
                <Input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Ex. : AGENCE FASO MEBO" />
              </div>
            </div>
            <div>
              <Label>Objet</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Ex. : Achat de matériels pour la confection du toboggan" />
            </div>

            <div className="space-y-2">
              <div className="hidden grid-cols-12 gap-2 text-xs font-medium text-muted-foreground sm:grid">
                <div className="col-span-5">Désignation</div>
                <div className="col-span-1">Quantité</div>
                <div className="col-span-1">Unité</div>
                {priced ? (
                  <>
                    <div className="col-span-2">Prix unitaire</div>
                    <div className="col-span-2 text-right">Prix total</div>
                  </>
                ) : (
                  <div className="col-span-4">Observations</div>
                )}
              </div>
              {parsed.map((l, i) => (
                <div key={i} className="grid grid-cols-12 items-start gap-2">
                  <div className="col-span-12 sm:col-span-5">
                    <DesignationField
                      products={products ?? []}
                      value={l.designation}
                      onText={(v) => updateLine(i, { designation: v })}
                      onPick={(p) => updateLine(i, { designation: p.name, unitPrice: priced ? String(p.sellingPrice) : l.unitPrice })}
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-1">
                    <Input inputMode="decimal" value={l.quantity} onChange={(e) => updateLine(i, { quantity: e.target.value })} aria-label="Quantité" />
                  </div>
                  <div className="col-span-4 sm:col-span-1">
                    <Input value={l.unit} onChange={(e) => updateLine(i, { unit: e.target.value })} placeholder="colis, T…" aria-label="Unité" />
                  </div>
                  {priced ? (
                    <>
                      <div className="col-span-4 sm:col-span-2">
                        <Input inputMode="decimal" value={l.unitPrice} onChange={(e) => updateLine(i, { unitPrice: e.target.value })} placeholder="0" aria-label="Prix unitaire" />
                      </div>
                      <div className="col-span-10 pt-2 text-right text-sm font-medium tabular-nums sm:col-span-2">{nf(lineTotal(l))}</div>
                    </>
                  ) : (
                    <div className="col-span-10 sm:col-span-4">
                      <Input value={l.observation} onChange={(e) => updateLine(i, { observation: e.target.value })} aria-label="Observations" />
                    </div>
                  )}
                  <div className="col-span-2 sm:col-span-1 sm:justify-self-end">
                    <Button type="button" size="icon" variant="ghost" onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : prev))} aria-label="Retirer la ligne">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, emptyLine()])}>
                <Plus className="h-4 w-4" />
                Ajouter une ligne
              </Button>
            </div>

            {priced && (
              <div className="rounded-md bg-secondary/50 p-3 text-sm">
                <div className="flex justify-between font-semibold">
                  <span>TOTAL TTC</span>
                  <span className="tabular-nums">{formatCurrency(grandTotal, currency)}</span>
                </div>
                {grandTotal > 0 && <p className="mt-1 text-xs uppercase text-muted-foreground">{numberToFrenchWords(grandTotal)} francs CFA</p>}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={create.isPending}>
              Annuler
            </Button>
            <Button
              variant="outline"
              disabled={!valid}
              loading={create.isPending && !printAfter}
              onClick={() => {
                setPrintAfter(false);
                create.mutate();
              }}
            >
              Enregistrer
            </Button>
            <Button
              disabled={!valid}
              loading={create.isPending && printAfter}
              onClick={() => {
                setPrintAfter(true);
                create.mutate();
              }}
            >
              <Printer className="h-4 w-4" />
              Enregistrer et imprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer ce document ?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {deleteTarget && `${DOC_LABELS[deleteTarget.type]} n° ${deleteTarget.number} (${deleteTarget.clientName}). Son numéro ne sera pas réutilisé.`}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Annuler
            </Button>
            <Button variant="destructive" loading={remove.isPending} onClick={() => deleteTarget && remove.mutate(deleteTarget.id)}>
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
