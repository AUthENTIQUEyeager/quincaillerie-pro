import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HandCoins } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { StatCard } from "@/components/common/StatCard";
import { formatCurrency, formatDate, PAYMENT_LABELS } from "@/lib/utils";

interface DebtRow {
  id: string;
  name: string;
  phone?: string | null;
  balance: number;
  since: string | null;
  lastPaymentAt: string | null;
}
interface Debts {
  customers: DebtRow[];
  suppliers: DebtRow[];
  totalCustomers: number;
  totalSuppliers: number;
}
type Kind = "customers" | "suppliers";

function ageDays(iso: string | null): string {
  if (!iso) return "—";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? "aujourd'hui" : `${d} j`;
}

export function DebtsTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["accounting-debts"], queryFn: async () => (await api.get<Debts>("/accounting/debts")).data });

  const [target, setTarget] = useState<{ kind: Kind; row: DebtRow } | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("ESPECES");

  const pay = useMutation({
    mutationFn: async () => api.post(`/${target!.kind}/${target!.row.id}/payments`, { amount: Number(amount), method }),
    onSuccess: () => {
      toast.success("Paiement enregistré");
      queryClient.invalidateQueries({ queryKey: ["accounting-debts"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-daily"] });
      setTarget(null);
      setAmount("");
      setMethod("ESPECES");
    },
  });

  function openPay(kind: Kind, row: DebtRow) {
    setTarget({ kind, row });
    setAmount(String(row.balance));
    setMethod("ESPECES");
  }

  const amountNum = Number(amount);
  const invalid = !target || !Number.isFinite(amountNum) || amountNum <= 0 || amountNum > target.row.balance + 0.005;

  function section(kind: Kind, title: string, rows: DebtRow[], empty: string, actionLabel: string) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {!rows.length ? (
            <EmptyState icon={HandCoins} title={empty} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nom</TableHead>
                  <TableHead>Dette</TableHead>
                  <TableHead>Depuis</TableHead>
                  <TableHead>Dernier paiement</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium">{r.name}</div>
                      {r.phone && <div className="text-xs text-muted-foreground">{r.phone}</div>}
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">{formatCurrency(r.balance, currency)}</TableCell>
                    <TableCell className="text-muted-foreground">{r.since ? `${formatDate(r.since)} (${ageDays(r.since)})` : "—"}</TableCell>
                    <TableCell className="text-muted-foreground">{r.lastPaymentAt ? formatDate(r.lastPaymentAt) : "Aucun"}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => openPay(kind, r)}>
                        {actionLabel}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    );
  }

  if (isLoading || !data) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <StatCard label="Les clients nous doivent" value={formatCurrency(data.totalCustomers, currency)} icon={HandCoins} tone="warning" />
        <StatCard label="Nous devons aux fournisseurs" value={formatCurrency(data.totalSuppliers, currency)} icon={HandCoins} />
      </div>
      {section("customers", "Dettes des clients", data.customers, "Aucun client ne doit d'argent", "Encaisser")}
      {section("suppliers", "Dettes envers les fournisseurs", data.suppliers, "Aucune dette envers un fournisseur", "Payer")}

      <Dialog open={!!target} onOpenChange={(o) => !o && !pay.isPending && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{target?.kind === "customers" ? "Encaisser un paiement" : "Payer un fournisseur"}</DialogTitle>
          </DialogHeader>
          {target && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!invalid) pay.mutate();
              }}
            >
              <p className="text-sm text-muted-foreground">
                {target.row.name} — dette actuelle : <span className="font-semibold">{formatCurrency(target.row.balance, currency)}</span>
              </p>
              <div>
                <Label>Montant</Label>
                <Input type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
                {amountNum > target.row.balance + 0.005 && <p className="mt-1 text-xs text-destructive">Le montant dépasse la dette.</p>}
              </div>
              <div>
                <Label>Mode de paiement</Label>
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  {Object.entries(PAYMENT_LABELS)
                    .filter(([k]) => k !== "MIXTE")
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </Select>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setTarget(null)}>
                  Annuler
                </Button>
                <Button type="submit" disabled={invalid} loading={pay.isPending}>
                  Enregistrer le paiement
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
