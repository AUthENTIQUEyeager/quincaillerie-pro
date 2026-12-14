import { useState } from "react";
import { DebtsTab } from "@/components/accounting/DebtsTab";
import { DailyJournalTab } from "@/components/accounting/DailyJournalTab";
import { AdjustmentsTab } from "@/components/accounting/AdjustmentsTab";
import { AvoirsTab, ClosingsTab } from "@/components/accounting/AvoirsTab";
import { useQuery } from "@tanstack/react-query";
import { Calculator, Download, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { StatCard } from "@/components/common/StatCard";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDate, paymentLabel } from "@/lib/utils";
import { TrendingUp, ShoppingCart, Package, Wallet } from "lucide-react";

interface Summary {
  revenue: number;
  purchases: number;
  expenses: number;
  profit: number;
  expensesByCategory: { category: string; total: number }[];
  paymentsByMethod: { method: string; total: number }[];
  sales: { id: string; number: string; totalAmount: number; createdAt: string }[];
  purchaseList: { id: string; number: string; totalAmount: number; createdAt: string }[];
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AccountingPage() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tab, setTab] = useState<"resume" | "journal" | "dettes" | "avoirs" | "arrets" | "rabais">("journal");

  const { data, isLoading } = useQuery({
    queryKey: ["accounting-summary", from, to],
    queryFn: async () => (await api.get<Summary>("/accounting/summary", { params: { from: from || undefined, to: to || undefined } })).data,
  });

  function exportCsv() {
    if (!data) return;
    const rows: (string | number)[][] = [
      ["Rapport comptable"],
      ["Chiffre d'affaires", data.revenue],
      ["Achats", data.purchases],
      ["Dépenses", data.expenses],
      ["Bénéfice", data.profit],
      [],
      ["Encaissements par mode de paiement"],
      ...(data.paymentsByMethod ?? []).map((p) => [paymentLabel(p.method), p.total]),
      [],
      ["Ventes"],
      ["Numéro", "Date", "Montant"],
      ...data.sales.map((s) => [s.number, formatDate(s.createdAt), s.totalAmount]),
      [],
      ["Achats"],
      ["Numéro", "Date", "Montant"],
      ...data.purchaseList.map((p) => [p.number, formatDate(p.createdAt), p.totalAmount]),
    ];
    downloadCsv(`rapport-comptable-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  }

  return (
    <div>
      <PageHeader
        title="Comptabilité"
        description="Journal du jour, dettes, recettes et bénéfices de votre entreprise"
        actions={
          tab !== "resume" ? undefined : (
          <>
            <Button variant="outline" onClick={exportCsv} disabled={!data}>
              <Download className="h-4 w-4" />
              Export Excel (CSV)
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Export PDF
            </Button>
          </>
          )
        }
      />

      <div className="mb-6 flex gap-1 overflow-x-auto rounded-lg border border-border bg-card p-1 scrollbar-thin print:hidden">
        {([["journal", "Journal du jour"], ["dettes", "Dettes"], ["avoirs", "Avoirs"], ["arrets", "Arrêts de caisse"], ["rabais", "Rabais"], ["resume", "Résumé & bénéfices"]] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={"flex-1 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors " + (tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "journal" && <DailyJournalTab />}
      {tab === "dettes" && <DebtsTab />}
      {tab === "avoirs" && <AvoirsTab />}
      {tab === "arrets" && <ClosingsTab />}
      {tab === "rabais" && <AdjustmentsTab />}

      {tab === "resume" && (
      <>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div>
          <Label>Du</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <Label>Au</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {isLoading || !data ? null : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 mb-6">
            <StatCard label="Recettes" value={formatCurrency(data.revenue, currency)} icon={TrendingUp} tone="success" />
            <StatCard label="Achats" value={formatCurrency(data.purchases, currency)} icon={ShoppingCart} />
            <StatCard label="Dépenses" value={formatCurrency(data.expenses, currency)} icon={Wallet} />
            <StatCard label="Bénéfice" value={formatCurrency(data.profit, currency)} icon={Package} tone={data.profit >= 0 ? "success" : "destructive"} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Encaissements par mode de paiement</CardTitle>
              </CardHeader>
              <CardContent>
                {!data.paymentsByMethod?.length ? (
                  <EmptyState icon={Calculator} title="Aucun encaissement sur cette période" />
                ) : (
                  <div className="space-y-2">
                    {data.paymentsByMethod.map((p) => (
                      <div key={p.method} className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          {paymentLabel(p.method)}
                          {p.method === "MIXTE" && " (anciennes ventes, non détaillé)"}
                        </span>
                        <span className="font-medium tabular-nums">{formatCurrency(p.total, currency)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
                      <span>Total encaissé</span>
                      <span className="tabular-nums">{formatCurrency(data.paymentsByMethod.reduce((s, p) => s + p.total, 0), currency)}</span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Dépenses par catégorie</CardTitle>
              </CardHeader>
              <CardContent>
                {!data.expensesByCategory.length ? (
                  <EmptyState icon={Calculator} title="Aucune dépense sur cette période" />
                ) : (
                  <div className="space-y-2">
                    {data.expensesByCategory.map((e) => (
                      <div key={e.category} className="flex justify-between text-sm">
                        <span className="text-muted-foreground">{e.category}</span>
                        <span className="font-medium tabular-nums">{formatCurrency(e.total, currency)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Dernières ventes</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>N°</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Montant</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.sales.slice(0, 10).map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono text-xs">{s.number}</TableCell>
                        <TableCell className="text-muted-foreground">{formatDate(s.createdAt)}</TableCell>
                        <TableCell className="tabular-nums">{formatCurrency(s.totalAmount, currency)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </>
      )}
      </>
      )}
    </div>
  );
}
