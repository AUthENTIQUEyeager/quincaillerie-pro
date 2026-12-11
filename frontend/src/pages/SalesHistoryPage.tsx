import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Ban, Eye, X, Printer, QrCode } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/common/PageHeader";
import { PaperSizeSelect } from "@/components/common/PaperSizeSelect";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Skeleton } from "@/components/ui/skeleton";
import { DELIVERY_STATUS_LABELS, formatCurrency, formatDateTime, formatDeliveryNumber, formatQty, isLengthLine, itemQtyText, itemShownPrice, paymentLabel } from "@/lib/utils";
import toast from "react-hot-toast";
import { printPickupSlip, printSaleDocument } from "@/lib/printDocument";
import type { Sale, Company } from "@/types";

const statusVariant: Record<string, "success" | "destructive" | "warning"> = {
  VALIDEE: "success",
  ANNULEE: "destructive",
  RETOURNEE: "warning",
};

const deliveryVariant: Record<string, "success" | "warning" | "secondary"> = {
  EN_ATTENTE: "warning",
  PARTIELLE: "warning",
  SERVIE: "success",
  NON_APPLICABLE: "secondary",
};

// Annulation possible tant que rien n'a été remis (les ventes d'avant le bordereau n'ont pas ce suivi).
const canCancel = (s: Sale) => s.status === "VALIDEE" && s.type === "VENTE" && (s.deliveryNumber == null || s.deliveryStatus === "EN_ATTENTE");
// Nouveau reçu magasinier possible tant que tout n'a pas été remis.
const canReissue = (s: Sale) => s.status === "VALIDEE" && s.type === "VENTE" && s.deliveryNumber != null && (s.deliveryStatus === "EN_ATTENTE" || s.deliveryStatus === "PARTIELLE");

// Transforme une date "YYYY-MM-DD" en bornes de journée (00:00:00 -> 23:59:59.999) en heure locale.
function dayBounds(dateStr: string): { from: string; to: string } {
  const start = new Date(`${dateStr}T00:00:00`);
  const end = new Date(`${dateStr}T23:59:59.999`);
  return { from: start.toISOString(), to: end.toISOString() };
}

export default function SalesHistoryPage() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const queryClient = useQueryClient();
  const [dayFilter, setDayFilter] = useState("");

  const { data: sales, isLoading } = useQuery({
    queryKey: ["sales", dayFilter],
    queryFn: async () => {
      const params = dayFilter ? dayBounds(dayFilter) : undefined;
      return (await api.get<Sale[]>("/sales", { params })).data;
    },
  });

  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });
  const [printingId, setPrintingId] = useState<string | null>(null);

  // Devis : proforma A4. Vente : ticket 80 mm. Charge d'abord le détail complet (produits, paiements).
  async function printSale(id: string) {
    setPrintingId(id);
    try {
      const sale = (await api.get<Sale>(`/sales/${id}`)).data;
      const co = company ?? (await api.get<Company>("/settings")).data;
      printSaleDocument(sale, co);
    } catch {
      // l'erreur est déjà affichée par l'intercepteur axios
    } finally {
      setPrintingId(null);
    }
  }

  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [reissueTarget, setReissueTarget] = useState<Sale | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ["sale-detail", detailId],
    queryFn: async () => (await api.get<Sale>(`/sales/${detailId}`)).data,
    enabled: !!detailId,
  });

  const cancel = useMutation({
    mutationFn: async (id: string) => api.post(`/sales/${id}/cancel`),
    onSuccess: () => {
      toast.success("Vente annulée, stock restitué");
      queryClient.invalidateQueries({ queryKey: ["sales"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setCancelTarget(null);
    },
  });

  // Le code secret n'étant jamais conservé, un « nouveau reçu » = nouveau code ; l'ancien reçu devient inutilisable.
  const reissue = useMutation({
    mutationFn: async (id: string) => {
      const { pickupCode } = (await api.post<{ pickupCode: string }>(`/sales/${id}/pickup-code`)).data;
      const sale = (await api.get<Sale>(`/sales/${id}`)).data;
      const co = company ?? (await api.get<Company>("/settings")).data;
      return { sale, co, pickupCode };
    },
    onSuccess: ({ sale, co, pickupCode }) => {
      setReissueTarget(null);
      toast.success("Nouveau reçu magasinier généré. L'ancien ne fonctionne plus.");
      printPickupSlip(sale, co, pickupCode);
    },
  });

  return (
    <div>
      <PageHeader
        title="Historique des ventes"
        description="Consultez et gérez toutes vos ventes"
        actions={
          <div className="flex items-end gap-2">
            <PaperSizeSelect className="mb-1.5" />
            <div>
              <Label className="mb-1 text-xs">Voir une journée précise</Label>
              <Input type="date" className="h-9" value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} />
            </div>
            {dayFilter && (
              <Button variant="outline" size="icon" onClick={() => setDayFilter("")} aria-label="Effacer le filtre">
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        }
      />

      {isLoading ? null : !sales?.length ? (
        <EmptyState icon={ClipboardList} title={dayFilter ? "Aucune vente ce jour-là" : "Aucune vente enregistrée"} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>N°</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Vendeur</TableHead>
              <TableHead>Total</TableHead>
              <TableHead>Paiement</TableHead>
              <TableHead>Statut</TableHead>
              <TableHead>Remise</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sales.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="font-mono text-xs">
                  {s.number}
                  {s.deliveryNumber != null && <span className="block text-muted-foreground">Bord. n° {formatDeliveryNumber(s.deliveryNumber)}</span>}
                </TableCell>
                <TableCell className="text-muted-foreground">{formatDateTime(s.createdAt)}</TableCell>
                <TableCell>{s.customer?.name || "Comptant"}</TableCell>
                <TableCell className="text-muted-foreground">{s.user?.name || "—"}</TableCell>
                <TableCell className="font-medium tabular-nums">{formatCurrency(s.totalAmount, currency)}</TableCell>
                <TableCell className="text-muted-foreground">
                  {s.type === "VENTE" ? paymentLabel(s.paymentMethod) : "—"}
                </TableCell>
                <TableCell>
                  <Badge variant={statusVariant[s.status] || "secondary"}>{s.status}</Badge>
                </TableCell>
                <TableCell>
                  {s.type === "VENTE" && s.status === "VALIDEE" && s.deliveryNumber != null ? (
                    <Badge variant={deliveryVariant[s.deliveryStatus ?? "NON_APPLICABLE"] || "secondary"}>{DELIVERY_STATUS_LABELS[s.deliveryStatus ?? "NON_APPLICABLE"]}</Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="icon" onClick={() => setDetailId(s.id)} aria-label="Voir les détails">
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => printSale(s.id)} disabled={printingId === s.id} aria-label={s.type === "DEVIS" ? "Imprimer le devis" : "Imprimer le reçu"} title={s.type === "DEVIS" ? "Imprimer le devis proforma (A4)" : s.deliveryNumber != null ? "Réimprimer le bordereau client" : "Imprimer le reçu (ticket)"}>
                    <Printer className="h-4 w-4" />
                  </Button>
                  {canReissue(s) && (
                    <Button variant="ghost" size="icon" onClick={() => setReissueTarget(s)} aria-label="Nouveau reçu magasinier" title="Imprimer un nouveau reçu magasinier (l'ancien sera annulé)">
                      <QrCode className="h-4 w-4" />
                    </Button>
                  )}
                  {canCancel(s) && (
                    <Button variant="ghost" size="icon" onClick={() => setCancelTarget(s)} aria-label="Annuler">
                      <Ban className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(v) => !v && setCancelTarget(null)}
        title={`Annuler la vente ${cancelTarget?.number} ?`}
        description="Le stock sera automatiquement restitué aux dépôts."
        onConfirm={() => cancelTarget && cancel.mutate(cancelTarget.id)}
        loading={cancel.isPending}
        confirmLabel="Annuler la vente"
      />

      <ConfirmDialog
        open={!!reissueTarget}
        onOpenChange={(v) => !v && setReissueTarget(null)}
        title={`Nouveau reçu magasinier pour la vente ${reissueTarget?.number} ?`}
        description="Un nouveau code est généré et imprimé. Le reçu magasinier précédent (perdu, volé ou abîmé) ne fonctionnera plus. Les produits déjà remis restent comptés."
        onConfirm={() => reissueTarget && reissue.mutate(reissueTarget.id)}
        loading={reissue.isPending}
        confirmLabel="Générer et imprimer"
        variant="default"
      />

      <Dialog open={!!detailId} onOpenChange={(v) => !v && setDetailId(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Détails de la vente {detail?.number}</DialogTitle>
          </DialogHeader>

          {detailLoading || !detail ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-xs text-muted-foreground">Date</p>
                  <p className="font-medium">{formatDateTime(detail.createdAt)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Statut</p>
                  <Badge variant={statusVariant[detail.status] || "secondary"}>{detail.status}</Badge>
                </div>
                {detail.type === "VENTE" && detail.deliveryNumber != null && (
                  <div>
                    <p className="text-xs text-muted-foreground">Bordereau n° {formatDeliveryNumber(detail.deliveryNumber)}</p>
                    <Badge variant={deliveryVariant[detail.deliveryStatus ?? "NON_APPLICABLE"] || "secondary"}>{DELIVERY_STATUS_LABELS[detail.deliveryStatus ?? "NON_APPLICABLE"]}</Badge>
                  </div>
                )}
                <div>
                  <p className="text-xs text-muted-foreground">Client</p>
                  <p className="font-medium">{detail.customer?.name || "Client comptant"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Vendeur</p>
                  <p className="font-medium">{detail.user?.name || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Dépôt</p>
                  <p className="font-medium">{detail.store?.name || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Mode de paiement</p>
                  <p className="font-medium">{paymentLabel(detail.paymentMethod)}</p>
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Produits</p>
                <div className="rounded-md border border-border divide-y divide-border">
                  {detail.items.map((it) => (
                    <div key={it.id} className="flex items-center justify-between px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{it.product?.name || it.productId}</p>
                        <p className="text-xs text-muted-foreground">
                          {itemQtyText(it)} x {formatCurrency(itemShownPrice(it).price, currency)}
                          {itemShownPrice(it).per ? ` /${itemShownPrice(it).per}` : ""}
                          {it.discount > 0 && ` — rabais −${formatCurrency(it.discount, currency)}`}
                          {detail.deliveryNumber != null && detail.status === "VALIDEE" &&
                            ` — remis : ${formatQty(it.deliveredQty ?? 0)} / ${formatQty(it.quantity)}${isLengthLine(it) ? " feuilles" : ""}`}
                        </p>
                      </div>
                      <p className="shrink-0 font-medium tabular-nums">{formatCurrency(it.total, currency)}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1 border-t border-border pt-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Sous-total</span>
                  <span className="tabular-nums">{formatCurrency(detail.subtotal, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{detail.discount < 0 ? "Majoration" : "Rabais sur le total"}</span>
                  <span className="tabular-nums">{formatCurrency(Math.abs(detail.discount), currency)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span>Total</span>
                  <span className="tabular-nums">{formatCurrency(detail.totalAmount, currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payé</span>
                  <span className="tabular-nums">{formatCurrency(detail.paidAmount, currency)}</span>
                </div>
                {detail.type === "VENTE" && detail.totalAmount - detail.paidAmount > 0.0001 && (
                  <div className="flex justify-between font-medium">
                    <span className="text-muted-foreground">Reste à payer</span>
                    <span className="tabular-nums">{formatCurrency(detail.totalAmount - detail.paidAmount, currency)}</span>
                  </div>
                )}
              </div>

              {!!detail.salePayments?.length && (
                <div>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Paiements</p>
                  <div className="rounded-md border border-border divide-y divide-border">
                    {detail.salePayments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between px-3 py-2">
                        <span>{paymentLabel(p.method)}</span>
                        <span className="font-medium tabular-nums">{formatCurrency(p.amount, currency)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            {detail && company && (
              <Button variant="outline" onClick={() => printSaleDocument(detail, company)}>
                <Printer className="h-4 w-4" />
                {detail.type === "DEVIS" ? "Imprimer le devis" : "Imprimer le reçu"}
              </Button>
            )}
            <Button variant="outline" onClick={() => setDetailId(null)}>
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
