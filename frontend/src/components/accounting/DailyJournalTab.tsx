import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { StatCard } from "@/components/common/StatCard";
import { formatCurrency, paymentLabel } from "@/lib/utils";
import { TrendingUp, HandCoins, Wallet } from "lucide-react";

interface Daily {
  totals: {
    salesCount: number; revenue: number; cancelledCount: number; quotesCount: number;
    collectedOnSales: number; newCustomerDebt: number; debtCollected: number; totalCollected: number;
    depositsIn?: number; depositsRefunded?: number; paidByAvoir?: number; returnsRefunded?: number; paidByExchange?: number;
    purchases: number; supplierPaid: number; expenses: number; cashBalance: number; result: number;
  };
  collectedByMethod: { method: string; total: number }[];
  byUser: { name: string; count: number; total: number; unpaid: number }[];
  sales: { id: string; number: string; deliveryNumber: number | null; type: string; status: string; time: string; customer: string | null; cashier: string | null; total: number; paid: number; items: string[] }[];
  purchases: { id: string; number: string; time: string; supplier: string | null; total: number; paid: number }[];
  expenses: { id: string; time: string; category: string; label: string; amount: number }[];
  customerPayments: { id: string; time: string; customer: string | null; amount: number; method: string }[];
  supplierPayments: { id: string; time: string; supplier: string | null; amount: number; method: string }[];
  deliveries: { id: string; time: string; by: string | null; saleNumber: string; deliveryNumber: number | null; lines: number }[];
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function csv(filename: string, rows: (string | number)[][]) {
  const text = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DailyJournalTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const [day, setDay] = useState(todayLocal());
  const money = (n: number) => formatCurrency(n, currency);

  // Début et fin de la journée locale de l'utilisateur
  const [y, m, d] = day.split("-").map(Number);
  const from = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
  const to = new Date(y, (m || 1) - 1, (d || 1) + 1, 0, 0, 0, 0);

  const { data, isLoading } = useQuery({
    queryKey: ["accounting-daily", day],
    queryFn: async () => (await api.get<Daily>("/accounting/daily", { params: { from: from.toISOString(), to: to.toISOString() } })).data,
    enabled: !!day && !isNaN(from.getTime()),
  });

  function exportCsv() {
    if (!data) return;
    const t = data.totals;
    csv(`journal-${day}.csv`, [
      [`Journal du ${day}`],
      ["Ventes (nombre)", t.salesCount], ["Chiffre d'affaires", t.revenue], ["Encaissé sur les ventes", t.collectedOnSales],
      ["Nouvelles dettes clients", t.newCustomerDebt], ["Dettes clients encaissées", t.debtCollected], ["Avoirs déposés", t.depositsIn ?? 0], ["Avoirs remboursés", t.depositsRefunded ?? 0], ["Total encaissé (cash remis)", t.totalCollected],
      ["Achats", t.purchases], ["Payé aux fournisseurs", t.supplierPaid], ["Dépenses", t.expenses], ["Espèces en caisse (solde du jour)", t.cashBalance],
      [],
      ["Ventes"], ["Heure", "N°", "Type", "Statut", "Client", "Caissier", "Total", "Payé", "Reste", "Articles"],
      ...data.sales.map((s) => [hhmm(s.time), s.number, s.type, s.status, s.customer ?? "", s.cashier ?? "", s.total, s.paid, Math.max(s.total - s.paid, 0), s.items.join(" ; ")]),
      [],
      ["Achats"], ["Heure", "N°", "Fournisseur", "Total", "Payé"],
      ...data.purchases.map((p) => [hhmm(p.time), p.number, p.supplier ?? "", p.total, p.paid]),
      [],
      ["Dépenses"], ["Heure", "Catégorie", "Libellé", "Montant"],
      ...data.expenses.map((e) => [hhmm(e.time), e.category, e.label, e.amount]),
      [],
      ["Dettes clients encaissées"], ["Heure", "Client", "Mode", "Montant"],
      ...data.customerPayments.map((p) => [hhmm(p.time), p.customer ?? "", paymentLabel(p.method), p.amount]),
      [],
      ["Paiements fournisseurs"], ["Heure", "Fournisseur", "Mode", "Montant"],
      ...data.supplierPayments.map((p) => [hhmm(p.time), p.supplier ?? "", paymentLabel(p.method), p.amount]),
    ]);
  }

  const none = <p className="px-6 py-4 text-sm text-muted-foreground">Rien ce jour-là.</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Label>Journée</Label>
          <Input type="date" value={day} max={todayLocal()} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" onClick={exportCsv} disabled={!data}>
            <Download className="h-4 w-4" />
            Export Excel (CSV)
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            Imprimer
          </Button>
        </div>
      </div>

      {isLoading || !data ? null : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label={`Ventes (${data.totals.salesCount})`} value={money(data.totals.revenue)} icon={TrendingUp} tone="success" />
            <StatCard label="Cash remis (total encaissé)" value={money(data.totals.totalCollected)} icon={Wallet} tone="success" />
            <StatCard label="Nouvelles dettes clients" value={money(data.totals.newCustomerDebt)} icon={HandCoins} tone="warning" />
            <StatCard label="Espèces en caisse (solde)" value={money(data.totals.cashBalance)} icon={Wallet} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Bilan de la journée</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
              {[
                ["Chiffre d'affaires (ventes validées)", data.totals.revenue],
                ["Encaissé au moment des ventes", data.totals.collectedOnSales],
                ["Dettes clients encaissées ce jour", data.totals.debtCollected],
                ["Avoirs déposés par les clients", data.totals.depositsIn ?? 0],
                ["Avoirs remboursés aux clients", data.totals.depositsRefunded ?? 0],
                ["Ventes payées avec un avoir (déjà encaissé)", data.totals.paidByAvoir ?? 0],
                ["Produits rapportés remboursés aux clients", data.totals.returnsRefunded ?? 0],
                ["Ventes payées par un échange (produits rapportés)", data.totals.paidByExchange ?? 0],
                ["Nouvelles dettes clients (reste à payer)", data.totals.newCustomerDebt],
                ["Achats du jour", data.totals.purchases],
                ["Payé aux fournisseurs", data.totals.supplierPaid],
                ["Dépenses", data.totals.expenses],
                ["Résultat du jour (ventes − achats − dépenses)", data.totals.result],
              ].map(([label, value]) => (
                <div key={label as string} className="flex justify-between border-b border-border/50 py-1">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="font-medium tabular-nums">{money(value as number)}</span>
                </div>
              ))}
              <p className="col-span-full pt-2 text-xs text-muted-foreground">
                {data.totals.cancelledCount} vente(s) annulée(s) · {data.totals.quotesCount} devis · solde espèces = espèces encaissées − dépenses − paiements fournisseurs en espèces − avoirs rendus en espèces.
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Encaissements par mode de paiement</CardTitle>
              </CardHeader>
              <CardContent>
                {!data.collectedByMethod.length ? (
                  none
                ) : (
                  <div className="space-y-2 text-sm">
                    {data.collectedByMethod.map((c) => (
                      <div key={c.method} className="flex justify-between">
                        <span className="text-muted-foreground">{paymentLabel(c.method)}</span>
                        <span className="font-medium tabular-nums">{money(c.total)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Par caissier</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!data.byUser.length ? (
                  none
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Caissier</TableHead>
                        <TableHead>Ventes</TableHead>
                        <TableHead>Total</TableHead>
                        <TableHead>À crédit</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.byUser.map((u) => (
                        <TableRow key={u.name}>
                          <TableCell>{u.name}</TableCell>
                          <TableCell>{u.count}</TableCell>
                          <TableCell className="tabular-nums">{money(u.total)}</TableCell>
                          <TableCell className="tabular-nums">{money(u.unpaid)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Ventes et devis du jour</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {!data.sales.length ? (
                none
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Heure</TableHead>
                      <TableHead>N°</TableHead>
                      <TableHead>Client</TableHead>
                      <TableHead>Caissier</TableHead>
                      <TableHead>Articles</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Payé</TableHead>
                      <TableHead>Reste</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.sales.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="text-muted-foreground">{hhmm(s.time)}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {s.number}
                          {s.type === "DEVIS" && <Badge variant="secondary" className="ml-1">Devis</Badge>}
                          {s.status !== "VALIDEE" && s.type !== "DEVIS" && <Badge variant="destructive" className="ml-1">Annulée</Badge>}
                        </TableCell>
                        <TableCell>{s.customer ?? "—"}</TableCell>
                        <TableCell>{s.cashier ?? "—"}</TableCell>
                        <TableCell className="max-w-xs text-xs text-muted-foreground">{s.items.join(" · ")}</TableCell>
                        <TableCell className="tabular-nums">{money(s.total)}</TableCell>
                        <TableCell className="tabular-nums">{s.type === "DEVIS" ? "—" : money(s.paid)}</TableCell>
                        <TableCell className="tabular-nums">{s.type === "DEVIS" || s.status !== "VALIDEE" ? "—" : money(Math.max(s.total - s.paid, 0))}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Dettes clients encaissées</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!data.customerPayments.length ? none : (
                  <Table>
                    <TableBody>
                      {data.customerPayments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-muted-foreground">{hhmm(p.time)}</TableCell>
                          <TableCell>{p.customer}</TableCell>
                          <TableCell className="text-muted-foreground">{paymentLabel(p.method)}</TableCell>
                          <TableCell className="tabular-nums">{money(p.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Paiements aux fournisseurs</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!data.supplierPayments.length ? none : (
                  <Table>
                    <TableBody>
                      {data.supplierPayments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-muted-foreground">{hhmm(p.time)}</TableCell>
                          <TableCell>{p.supplier}</TableCell>
                          <TableCell className="text-muted-foreground">{paymentLabel(p.method)}</TableCell>
                          <TableCell className="tabular-nums">{money(p.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Achats</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!data.purchases.length ? none : (
                  <Table>
                    <TableBody>
                      {data.purchases.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="text-muted-foreground">{hhmm(p.time)}</TableCell>
                          <TableCell className="font-mono text-xs">{p.number}</TableCell>
                          <TableCell>{p.supplier ?? "—"}</TableCell>
                          <TableCell className="tabular-nums">{money(p.total)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Dépenses</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {!data.expenses.length ? none : (
                  <Table>
                    <TableBody>
                      {data.expenses.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="text-muted-foreground">{hhmm(e.time)}</TableCell>
                          <TableCell>{e.label}</TableCell>
                          <TableCell className="text-muted-foreground">{e.category}</TableCell>
                          <TableCell className="tabular-nums">{money(e.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Remises au magasin</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {!data.deliveries.length ? none : (
                <Table>
                  <TableBody>
                    {data.deliveries.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell className="text-muted-foreground">{hhmm(x.time)}</TableCell>
                        <TableCell className="font-mono text-xs">{x.saleNumber}</TableCell>
                        <TableCell>{x.lines} produit(s) remis</TableCell>
                        <TableCell className="text-muted-foreground">{x.by ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

