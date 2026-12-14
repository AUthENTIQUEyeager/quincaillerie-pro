import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PiggyBank, ShoppingCart, History, Undo2 } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDateTime, formatDeliveryNumber, paymentLabel } from "@/lib/utils";
import { MOVE_LABELS, printDepositReceipt, type DepositMove } from "@/lib/cash";
import type { Company, Customer } from "@/types";

const METHODS = ["ESPECES", "MOBILE_MONEY", "VIREMENT", "CARTE"] as const;
const parse = (t: string) => Number(t.replace(/\s/g, "").replace(",", "."));

// Onglet Avoirs : un client dépose de l'argent d'avance ; il le dépense plus tard en choisissant ses articles.
export function PosAvoirsTab({ onUse }: { onUse: (customer: Customer) => void }) {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const role = useAuthStore((s) => s.user?.role);
  const isManager = role === "PROPRIETAIRE" || role === "GERANT";
  const queryClient = useQueryClient();
  const money = (n: number) => formatCurrency(n, currency);

  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: async () => (await api.get<Customer[]>("/customers")).data });
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });
  const holders = useMemo(() => (customers ?? []).filter((c) => (c.credit ?? 0) > 0.005).sort((a, b) => (b.credit ?? 0) - (a.credit ?? 0)), [customers]);
  const totalHeld = holders.reduce((s, c) => s + (c.credit ?? 0), 0);

  const [customerId, setCustomerId] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("ESPECES");
  const [note, setNote] = useState("");
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState<string>("ESPECES");
  const [historyId, setHistoryId] = useState<string | null>(null);

  const selected = customers?.find((c) => c.id === customerId);
  const credit = selected?.credit ?? 0;
  const amountNum = parse(amount);
  const amountOk = amount.trim() !== "" && Number.isFinite(amountNum) && amountNum > 0;
  const identityOk = !!customerId || (newName.trim() !== "" && newPhone.trim() !== "");
  const refundNum = parse(refundAmount);
  const refundOk = refundAmount.trim() !== "" && Number.isFinite(refundNum) && refundNum > 0 && refundNum <= credit + 0.005;

  const { data: history } = useQuery({
    queryKey: ["customer-deposits", historyId],
    enabled: !!historyId,
    queryFn: async () => (await api.get<{ name: string; credit: number; moves: DepositMove[] }>(`/customers/${historyId}/deposits`)).data,
  });

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["customers"] });
    queryClient.invalidateQueries({ queryKey: ["customer-deposits"] });
    queryClient.invalidateQueries({ queryKey: ["cash-day"] });
    queryClient.invalidateQueries({ queryKey: ["accounting-daily"] });
    queryClient.invalidateQueries({ queryKey: ["accounting-avoirs"] });
  }

  const deposit = useMutation({
    mutationFn: async () => {
      let id = customerId;
      if (!id) {
        const { data: created } = await api.post<Customer>("/customers", { name: newName.trim(), phone: newPhone.trim() });
        id = created.id;
      }
      const { data } = await api.post<{ credit: number; customer: { id: string; name: string; phone?: string | null }; deposit: { createdAt: string; userName?: string | null } }>(
        `/customers/${id}/deposits`,
        { amount: amountNum, method, note: note.trim() || null }
      );
      return data;
    },
    onSuccess: (data) => {
      toast.success(`Dépôt de ${money(amountNum)} enregistré. Avoir de ${data.customer.name} : ${money(data.credit)}`);
      if (company) {
        printDepositReceipt(company, {
          type: "DEPOT", customer: data.customer.name, phone: data.customer.phone, amount: amountNum, method, credit: data.credit,
          by: data.deposit.userName, note: note.trim() || null, date: data.deposit.createdAt,
        });
      }
      setCustomerId(data.customer.id);
      setNewName("");
      setNewPhone("");
      setAmount("");
      setNote("");
      refresh();
    },
  });

  const refund = useMutation({
    mutationFn: async () => (await api.post<{ createdAt: string; userName?: string | null }>(`/customers/${customerId}/refunds`, { amount: refundNum, method: refundMethod })).data,
    onSuccess: (d) => {
      toast.success(`${money(refundNum)} rendu à ${selected?.name ?? "au client"}`);
      if (company && selected) {
        printDepositReceipt(company, {
          type: "REMBOURSEMENT", customer: selected.name, phone: selected.phone, amount: refundNum, method: refundMethod,
          credit: Math.max(credit - refundNum, 0), by: d.userName, date: d.createdAt,
        });
      }
      setRefundOpen(false);
      setRefundAmount("");
      refresh();
    },
  });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* ---------------- Dépôt ---------------- */}
      <Card className="self-start">
        <CardContent className="space-y-4 pt-5">
          <h2 className="font-display text-lg font-semibold">Dépôt d'avoir</h2>
          <p className="text-sm text-muted-foreground">Le client laisse de l'argent maintenant et choisira ses articles plus tard. Chaque dépôt s'ajoute à son avoir.</p>
          <div>
            <Label>Client</Label>
            <Select
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value);
                setRefundOpen(false);
              }}
            >
              <option value="">Nouveau client…</option>
              {customers?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {(c.credit ?? 0) > 0.005 ? ` — avoir ${money(c.credit ?? 0)}` : ""}
                </option>
              ))}
            </Select>
          </div>
          {!customerId ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="Nom du client *" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <Input type="tel" inputMode="tel" placeholder="Numéro de téléphone *" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
            </div>
          ) : (
            <div className="rounded-md bg-success/10 p-3">
              <p className="text-sm text-muted-foreground">Avoir disponible</p>
              <p className="font-display text-3xl font-bold tabular-nums text-success">{money(credit)}</p>
              {selected?.phone && <p className="text-xs text-muted-foreground">{selected.phone}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" disabled={credit <= 0.005} onClick={() => selected && onUse(selected)}>
                  <ShoppingCart className="h-4 w-4" />
                  Choisir les articles
                </Button>
                <Button size="sm" variant="outline" onClick={() => setHistoryId(customerId)}>
                  <History className="h-4 w-4" />
                  Historique
                </Button>
                {isManager && credit > 0.005 && (
                  <Button size="sm" variant="outline" onClick={() => setRefundOpen((o) => !o)}>
                    <Undo2 className="h-4 w-4" />
                    Rembourser
                  </Button>
                )}
              </div>
              {refundOpen && (
                <div className="mt-3 space-y-2 border-t border-border pt-3">
                  <p className="text-xs font-medium">Rendre de l'argent au client (sortie de caisse)</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input type="text" inputMode="decimal" placeholder={`max ${money(credit)}`} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
                    <Select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}>
                      {METHODS.map((m) => (
                        <option key={m} value={m}>
                          {paymentLabel(m)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {refundAmount.trim() && refundNum > credit + 0.005 && <p className="text-xs font-medium text-destructive">Le montant dépasse l'avoir.</p>}
                  <Button size="sm" variant="destructive" disabled={!refundOk} loading={refund.isPending} onClick={() => refund.mutate()}>
                    Rembourser {refundOk ? money(refundNum) : ""}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Montant déposé</Label>
              <Input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="ex. 500000" className="tabular-nums" />
            </div>
            <div>
              <Label>Mode</Label>
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {paymentLabel(m)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <Label>Note</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="facultatif (ex. pour le chantier de…)" maxLength={300} />
          </div>
          <Button className="w-full" disabled={!amountOk || !identityOk} loading={deposit.isPending} onClick={() => deposit.mutate()}>
            Enregistrer le dépôt {amountOk ? money(amountNum) : ""}
          </Button>
          {!identityOk && amountOk && <p className="text-xs text-muted-foreground">Nom et téléphone obligatoires pour un nouveau client.</p>}
        </CardContent>
      </Card>

      {/* ---------------- Avoirs en cours ---------------- */}
      <Card className="self-start">
        <CardContent className="space-y-3 pt-5">
          <h2 className="font-display text-lg font-semibold">Avoirs des clients</h2>
          <div>
            <p className="text-sm text-muted-foreground">Total déposé, pas encore dépensé</p>
            <p className="font-display text-3xl font-bold tabular-nums">{money(totalHeld)}</p>
          </div>
          {!holders.length ? (
            <EmptyState icon={PiggyBank} title="Aucun client n'a d'avoir" />
          ) : (
            <div className="divide-y divide-border">
              {holders.map((c) => (
                <div key={c.id} className={"flex flex-wrap items-center justify-between gap-2 py-2.5 " + (c.id === customerId ? "rounded-md bg-accent/40 px-2" : "")}>
                  <button type="button" className="min-w-0 text-left" onClick={() => setCustomerId(c.id)}>
                    <p className="font-medium">{c.name}</p>
                    {c.phone && <p className="text-xs text-muted-foreground">{c.phone}</p>}
                  </button>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <span className="mr-1 font-semibold tabular-nums text-success">{money(c.credit ?? 0)}</span>
                    <Button size="sm" onClick={() => onUse(c)}>
                      Choisir les articles
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setHistoryId(c.id)}>
                      Historique
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!historyId} onOpenChange={(o) => !o && setHistoryId(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Avoir {history?.name ? `de ${history.name}` : ""}</DialogTitle>
          </DialogHeader>
          {history && (
            <div className="space-y-3 text-sm">
              <p>
                Avoir disponible : <span className="font-semibold text-success">{money(history.credit)}</span>
              </p>
              <div className="max-h-[55vh] overflow-y-auto scrollbar-thin">
                {!history.moves.length ? (
                  <p className="text-muted-foreground">Aucun mouvement.</p>
                ) : (
                  history.moves.map((m) => {
                    const plus = m.type === "DEPOT" || m.type === "ANNULATION";
                    return (
                      <div key={m.id} className="flex justify-between gap-3 border-b border-border py-2 last:border-0">
                        <div>
                          <p className="font-medium">
                            {MOVE_LABELS[m.type] ?? m.type}
                            {m.sale ? ` · vente n°${formatDeliveryNumber(m.sale.deliveryNumber) || m.sale.number}` : ""}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTime(m.createdAt)}
                            {m.method ? ` · ${paymentLabel(m.method)}` : ""}
                            {m.userName ? ` · ${m.userName}` : ""}
                            {m.note ? ` · ${m.note}` : ""}
                          </p>
                        </div>
                        <span className={"shrink-0 font-semibold tabular-nums " + (plus ? "text-success" : "text-warning")}>
                          {plus ? "+" : "−"}
                          {money(m.amount)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
