import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency, formatDateTime, formatDeliveryNumber, formatQty } from "@/lib/utils";
import type { Sale, SaleItem, SaleReturn } from "@/types";

// Article d'une vente, avec ce que le client peut encore rapporter et la valeur d'une unité
type ReturnableItem = SaleItem & { returnable: number; unitValue: number };
type FoundSale = Omit<Sale, "items"> & { items: ReturnableItem[] };

/** Ce que le caissier fait de la valeur des produits rapportés */
export interface ExchangeCredit {
  returnId: string;
  number: string;
  amount: number;
  customerId: string | null;
  customerName: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function itemLabel(it: SaleItem) {
  const name = `${it.product?.name ?? "Article"}${it.color ? ` — ${it.color}` : ""}`;
  return it.pieceLength ? `${name} — feuilles de ${formatQty(it.pieceLength)} m` : name;
}
function unitOf(it: SaleItem) {
  return it.pieceLength ? "feuille(s)" : it.unit ?? it.product?.unit ?? "";
}

// ---------------------------------------------------------------------------------------------
// Retour / échange : on retrouve la vente d'origine (n° de vente ou de bordereau), on coche ce que
// le client rapporte, puis on échange contre d'autres produits, on rend l'argent ou on met en avoir.
// ---------------------------------------------------------------------------------------------
export function ReturnDialog({
  open,
  onOpenChange,
  currency,
  onExchange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  currency: string;
  onExchange: (credit: ExchangeCredit) => void;
}) {
  const money = (n: number) => formatCurrency(n, currency);
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FoundSale[] | null>(null);
  const [sale, setSale] = useState<FoundSale | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState("");
  // Retour enregistré, en attente de règlement (échange, argent rendu ou avoir)
  const [done, setDone] = useState<(SaleReturn & { customerName: string | null }) | null>(null);

  const { data: openReturns } = useQuery({
    queryKey: ["returns-open"],
    queryFn: async () => (await api.get<SaleReturn[]>("/returns/open")).data,
    enabled: open,
  });

  function reset() {
    setQ("");
    setFound(null);
    setSale(null);
    setQty({});
    setDamaged({});
    setNote("");
    setDone(null);
  }
  function close() {
    reset();
    onOpenChange(false);
  }

  const lookup = useMutation({
    mutationFn: async () => (await api.get<FoundSale[]>("/returns/lookup", { params: { q: q.trim() } })).data,
    onSuccess: (list) => {
      setFound(list);
      setSale(list.length === 1 ? list[0] : null);
      setQty({});
      setDamaged({});
    },
  });

  const qtyOf = (it: ReturnableItem) => {
    const v = Number((qty[it.id] ?? "").replace(",", "."));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const lines = (sale?.items ?? []).filter((it) => qtyOf(it) > 0);
  const tooMuch = lines.some((it) => qtyOf(it) > it.returnable + 1e-6 || (it.pieceLength && !Number.isInteger(qtyOf(it))));
  const total = round2(lines.reduce((s, it) => s + it.unitValue * qtyOf(it), 0));

  const create = useMutation({
    mutationFn: async () =>
      (
        await api.post<SaleReturn>("/returns", {
          saleId: sale!.id,
          items: lines.map((it) => ({ saleItemId: it.id, quantity: qtyOf(it), damaged: !!damaged[it.id] })),
          note: note.trim() || null,
        })
      ).data,
    onSuccess: (ret) => {
      toast.success(`Retour ${ret.number} enregistré : produits remis en stock`);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["stock"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["returns-open"] });
      setDone({ ...ret, customerName: sale?.customer?.name ?? null });
    },
  });

  const settle = useMutation({
    mutationFn: async (body: { mode: "REMBOURSEMENT" | "AVOIR"; method?: string }) => (await api.post<SaleReturn>(`/returns/${done!.id}/settle`, body)).data,
    onSuccess: (r, body) => {
      toast.success(body.mode === "AVOIR" ? `${money(r.toAvoir)} mis sur l'avoir du client` : `${money(r.refunded)} rendus au client`);
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["returns-open"] });
      queryClient.invalidateQueries({ queryKey: ["cash-day"] });
      close();
    },
  });

  function exchange() {
    if (!done) return;
    onExchange({ returnId: done.id, number: done.number, amount: done.remaining, customerId: done.customerId ?? null, customerName: done.customerName });
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(o) : close())}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Retour / échange de produits</DialogTitle>
        </DialogHeader>

        {!done ? (
          <div className="space-y-4">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim()) lookup.mutate();
              }}
            >
              <div className="flex-1">
                <Label>N° de la vente ou du bordereau (sur le reçu du client)</Label>
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ex. 125 ou V-2026-00125" autoFocus />
              </div>
              <Button type="submit" loading={lookup.isPending} disabled={!q.trim()}>
                <Search className="h-4 w-4" />
                Chercher
              </Button>
            </form>

            {found && found.length > 1 && !sale && (
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Plusieurs ventes correspondent :</p>
                {found.map((s) => (
                  <button key={s.id} type="button" onClick={() => setSale(s)} className="flex w-full justify-between rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-secondary">
                    <span>
                      {s.number} · bordereau {formatDeliveryNumber(s.deliveryNumber)} · {s.customer?.name ?? "Client comptant"}
                    </span>
                    <span className="text-muted-foreground">{formatDateTime(s.createdAt)}</span>
                  </button>
                ))}
              </div>
            )}

            {sale && (
              <div className="space-y-3">
                <div className="rounded-md bg-secondary/50 p-2 text-sm">
                  <b>{sale.number}</b> · bordereau {formatDeliveryNumber(sale.deliveryNumber)} · {sale.customer?.name ?? "Client comptant"} · {formatDateTime(sale.createdAt)} ·
                  total {money(sale.totalAmount)}
                </div>
                <div className="space-y-2">
                  {sale.items.map((it) => (
                    <div key={it.id} className="rounded-md border border-border p-2 text-sm">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{itemLabel(it)}</p>
                          <p className="text-xs text-muted-foreground">
                            Acheté : {formatQty(it.quantity)} {unitOf(it)} · peut être rapporté : {formatQty(it.returnable)} · valeur {money(it.unitValue)} / {it.pieceLength ? "feuille" : unitOf(it) || "unité"}
                          </p>
                        </div>
                        {it.returnable > 0 ? (
                          <div className="flex items-center gap-2">
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={qty[it.id] ?? ""}
                              onChange={(e) => /^\d*[.,]?\d*$/.test(e.target.value) && setQty((m) => ({ ...m, [it.id]: e.target.value }))}
                              placeholder="0"
                              aria-label={`Quantité rapportée : ${itemLabel(it)}`}
                              className={"h-8 w-20 text-center tabular-nums " + (qtyOf(it) > it.returnable + 1e-6 ? "border-destructive" : "")}
                            />
                            <label className="flex items-center gap-1 whitespace-nowrap text-xs">
                              <input type="checkbox" checked={!!damaged[it.id]} onChange={(e) => setDamaged((m) => ({ ...m, [it.id]: e.target.checked }))} className="h-4 w-4" />
                              abîmé
                            </label>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{(it.returnedQty ?? 0) > 0 ? "déjà rapporté" : "pas encore remis au client"}</span>
                        )}
                      </div>
                      {qtyOf(it) > 0 && (
                        <p className="mt-1 text-right text-xs tabular-nums">
                          {formatQty(qtyOf(it))} x {money(it.unitValue)} = <b>{money(round2(qtyOf(it) * it.unitValue))}</b>
                          {damaged[it.id] ? " · abîmé : pas remis en stock" : " · remis en stock"}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                <div>
                  <Label>Motif (facultatif)</Label>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="ex. mauvaise taille, couleur" />
                </div>
                <div className="flex items-center justify-between rounded-md bg-primary/10 p-3">
                  <span className="text-sm">Valeur des produits rapportés (prix payé, rabais compris)</span>
                  <span className="font-display text-xl font-bold tabular-nums text-primary">{money(total)}</span>
                </div>
                {tooMuch && <p className="text-sm text-destructive">Une quantité dépasse ce que le client peut rapporter.</p>}
                <Button className="w-full" size="lg" loading={create.isPending} disabled={!lines.length || tooMuch} onClick={() => create.mutate()}>
                  Valider le retour
                </Button>
              </div>
            )}

            {!sale && !!openReturns?.length && (
              <div className="space-y-1 border-t border-border pt-3">
                <p className="text-sm font-semibold">Retours pas encore réglés</p>
                {openReturns.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">
                      {r.number} · vente {r.sale?.number} · {r.sale?.customer?.name ?? "Client comptant"} · reste <b className="text-foreground">{money(r.remaining)}</b>
                    </span>
                    <Button size="sm" variant="outline" onClick={() => setDone({ ...r, customerName: r.sale?.customer?.name ?? null })}>
                      Régler
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="space-y-1 rounded-md bg-secondary/50 p-3">
              <div className="flex justify-between">
                <span>Retour {done.number}</span>
                <span className="font-semibold tabular-nums">{money(done.total)}</span>
              </div>
              {done.debtReduced > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Déduit de la dette du client sur cette vente</span>
                  <span className="tabular-nums">− {money(done.debtReduced)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1 font-semibold">
                <span>Valeur à utiliser</span>
                <span className="tabular-nums text-primary">{money(done.remaining)}</span>
              </div>
            </div>
            {done.remaining > 0.005 ? (
              <>
                <Button className="w-full" size="lg" onClick={exchange}>
                  Échanger contre d'autres produits
                </Button>
                <p className="text-xs text-muted-foreground">
                  La valeur s'applique sur la vente : le client paie la différence, ou on lui rend le surplus à la fin.
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Button variant="outline" loading={settle.isPending} onClick={() => settle.mutate({ mode: "REMBOURSEMENT", method: "ESPECES" })}>
                    Rendre en espèces
                  </Button>
                  <Button variant="outline" loading={settle.isPending} onClick={() => settle.mutate({ mode: "REMBOURSEMENT", method: "MOBILE_MONEY" })}>
                    Rendre en mobile money
                  </Button>
                  <Button variant="outline" loading={settle.isPending} disabled={!done.customerId} onClick={() => settle.mutate({ mode: "AVOIR" })}>
                    Mettre en avoir
                  </Button>
                </div>
                {!done.customerId && <p className="text-xs text-muted-foreground">Mettre en avoir : seulement pour une vente faite à un client enregistré.</p>}
              </>
            ) : (
              <Button className="w-full" onClick={close}>
                Terminer (tout a été déduit de la dette)
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
