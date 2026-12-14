import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HandCoins, Copy } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDate, formatDateTime, formatDeliveryNumber, itemQtyText, paymentLabel } from "@/lib/utils";
import type { Customer } from "@/types";

interface CreditSale {
  id: string;
  number: string;
  deliveryNumber: number | null;
  createdAt: string;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
  items: { quantity: number; unit?: string | null; pieceLength?: number | null; unitPrice: number; total: number; product: { name: string; unit: string } }[];
}
interface CustomerCredit {
  id: string;
  name: string;
  phone?: string | null;
  balance: number;
  sales: CreditSale[];
}
interface CustomerHistory {
  id: string;
  name: string;
  sales: { id: string; number: string; createdAt: string; totalAmount: number; paidAmount: number; status: string; type: string }[];
  payments: { id: string; amount: number; method: string; createdAt: string }[];
}

const METHODS = ["ESPECES", "MOBILE_MONEY", "VIREMENT", "CARTE"] as const;

// Onglet Crédits de la caisse : encaisser les dettes des clients et voir qui doit combien.
export function PosCreditsTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const queryClient = useQueryClient();
  const money = (n: number) => formatCurrency(n, currency);

  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: async () => (await api.get<Customer[]>("/customers")).data });
  const debtors = useMemo(() => (customers ?? []).filter((c) => c.balance > 0.005).sort((a, b) => b.balance - a.balance), [customers]);
  const totalDue = debtors.reduce((s, c) => s + c.balance, 0);

  const [customerId, setCustomerId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("ESPECES");
  const [saleId, setSaleId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);

  const { data: credit } = useQuery({
    queryKey: ["customer-credit", customerId],
    enabled: !!customerId,
    queryFn: async () => (await api.get<CustomerCredit>(`/customers/${customerId}/credit`)).data,
  });
  const { data: history } = useQuery({
    queryKey: ["customer-history", historyId],
    enabled: !!historyId,
    queryFn: async () => (await api.get<CustomerHistory>(`/customers/${historyId}`)).data,
  });

  function selectCustomer(id: string) {
    setCustomerId(id);
    setAmount("");
    setSaleId(null);
  }

  const amountNum = Number(amount.replace(/\s/g, "").replace(",", "."));
  const balance = credit?.balance ?? 0;
  const amountInvalid = !amount.trim() || !Number.isFinite(amountNum) || amountNum <= 0 || amountNum > balance + 0.005;

  const pay = useMutation({
    mutationFn: async () => api.post(`/customers/${customerId}/payments`, { amount: amountNum, method, ...(saleId ? { saleId } : {}) }),
    onSuccess: () => {
      toast.success(`Règlement de ${money(amountNum)} enregistré`);
      setAmount("");
      setSaleId(null);
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["customer-credit"] });
      queryClient.invalidateQueries({ queryKey: ["customer-history"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-debts"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-daily"] });
    },
  });

  // Relevé du client en texte, à coller dans un SMS ou WhatsApp
  async function copyStatement() {
    if (!credit) return;
    const lines = [
      `Relevé de ${credit.name}${credit.phone ? ` (${credit.phone})` : ""} au ${formatDate(new Date())}`,
      ...credit.sales.map(
        (s) =>
          `- Vente n°${formatDeliveryNumber(s.deliveryNumber) || s.number} du ${formatDate(s.createdAt)} : ${s.items
            .map((it) => `${itemQtyText(it)} ${it.product.name}`)
            .join(", ")} — total ${money(s.totalAmount)}, reste ${money(s.remaining)}`
      ),
      `Solde dû : ${money(credit.balance)}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("Relevé copié : collez-le dans un message au client");
    } catch {
      toast.error("Copie impossible sur cet appareil.");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* ---------------- Règlement de crédit ---------------- */}
      <Card className="self-start">
        <CardContent className="space-y-4 pt-5">
          <h2 className="font-display text-lg font-semibold">Règlement de crédit</h2>
          <div>
            <Label>Client</Label>
            <Select value={customerId} onChange={(e) => selectCustomer(e.target.value)}>
              <option value="">Choisir un client qui doit…</option>
              {debtors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {money(c.balance)}
                </option>
              ))}
            </Select>
          </div>

          {!customerId ? (
            <p className="text-sm text-muted-foreground">Choisissez un client, ou cliquez sur « Voir les ventes » dans la liste des crédits en cours.</p>
          ) : !credit ? null : (
            <>
              <div>
                <p className="text-sm text-muted-foreground">Solde dû</p>
                <p className="font-display text-3xl font-bold tabular-nums">{money(credit.balance)}</p>
                {credit.phone && <p className="text-xs text-muted-foreground">{credit.phone}</p>}
              </div>
              {credit.sales.length > 0 && (
                <p className="text-xs text-muted-foreground">{credit.sales.length} vente(s) non soldée(s), de la plus ancienne à la plus récente :</p>
              )}
              <div className="space-y-2">
                {credit.sales.map((s) => (
                  <div key={s.id} className={"rounded-md border p-3 " + (saleId === s.id ? "border-primary" : "border-border")}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-medium">
                        Vente n°{formatDeliveryNumber(s.deliveryNumber) || s.number} du {formatDate(s.createdAt)}
                      </p>
                      <p className="text-sm font-medium tabular-nums">crédit {money(s.totalAmount - s.paidAmount)}</p>
                    </div>
                    <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
                      {s.items.map((it, i) => (
                        <li key={i}>
                          {itemQtyText(it)} {it.product.name} = {money(it.total)}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Total {money(s.totalAmount)} · payé à la vente {money(s.paidAmount)}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <p className="font-semibold tabular-nums text-warning">Reste {money(s.remaining)}</p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAmount(String(s.remaining));
                          setSaleId(s.id);
                        }}
                      >
                        Payer ce reste
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Montant payé</Label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setSaleId(null);
                    }}
                    placeholder={`max ${money(balance)}`}
                    className={"tabular-nums " + (amount.trim() && amountInvalid ? "border-destructive" : "")}
                  />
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
              {amount.trim() && amountNum > balance + 0.005 && <p className="text-xs font-medium text-destructive">Le montant dépasse ce que le client doit.</p>}
              <div className="flex flex-wrap gap-2 [&>*]:flex-1 [&>*]:whitespace-nowrap">
                <Button disabled={amountInvalid} loading={pay.isPending} onClick={() => pay.mutate()}>
                  Enregistrer le règlement
                </Button>
                <Button variant="outline" onClick={copyStatement}>
                  <Copy className="h-4 w-4" />
                  Copier le relevé du client
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ---------------- Crédits en cours ---------------- */}
      <Card className="self-start">
        <CardContent className="space-y-3 pt-5">
          <h2 className="font-display text-lg font-semibold">Crédits en cours</h2>
          <div>
            <p className="text-sm text-muted-foreground">Total dû par les clients</p>
            <p className="font-display text-3xl font-bold tabular-nums">{money(totalDue)}</p>
          </div>
          {!debtors.length ? (
            <EmptyState icon={HandCoins} title="Aucun client ne doit d'argent" />
          ) : (
            <div className="divide-y divide-border">
              {debtors.map((c) => (
                <div key={c.id} className={"flex flex-wrap items-center justify-between gap-2 py-2.5 " + (c.id === customerId ? "rounded-md bg-accent/40 px-2" : "")}>
                  <div className="min-w-0">
                    <p className="font-medium">{c.name}</p>
                    {c.phone && <p className="text-xs text-muted-foreground">{c.phone}</p>}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <span className="mr-1 font-semibold tabular-nums text-warning">{money(c.balance)}</span>
                    <Button size="sm" variant="outline" onClick={() => selectCustomer(c.id)}>
                      Voir les ventes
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
            <DialogTitle>Historique {history?.name ? `de ${history.name}` : ""}</DialogTitle>
          </DialogHeader>
          {!history ? null : (
            <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm scrollbar-thin">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Règlements reçus</p>
                {!history.payments.length ? (
                  <p className="text-muted-foreground">Aucun règlement.</p>
                ) : (
                  history.payments.map((p) => (
                    <div key={p.id} className="flex justify-between border-b border-border py-1.5 last:border-0">
                      <span>
                        {formatDateTime(p.createdAt)} · {paymentLabel(p.method)}
                      </span>
                      <span className="font-medium tabular-nums text-success">{money(p.amount)}</span>
                    </div>
                  ))
                )}
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Dernières ventes</p>
                {history.sales
                  .filter((s) => s.type === "VENTE")
                  .map((s) => (
                    <div key={s.id} className="flex justify-between border-b border-border py-1.5 last:border-0">
                      <span>
                        {s.number} · {formatDate(s.createdAt)}
                        {s.status !== "VALIDEE" && <span className="text-muted-foreground"> ({s.status.toLowerCase()})</span>}
                      </span>
                      <span className="tabular-nums">
                        {money(s.totalAmount)}
                        {s.totalAmount - s.paidAmount > 0.005 && <span className="text-warning"> · crédit initial {money(s.totalAmount - s.paidAmount)}</span>}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
