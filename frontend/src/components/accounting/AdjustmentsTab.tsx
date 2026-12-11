import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgePercent, ShieldCheck, TrendingDown, TrendingUp, Download } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { EmptyState } from "@/components/common/EmptyState";
import { StatCard } from "@/components/common/StatCard";
import { formatCurrency, formatDateTime, itemQtyText } from "@/lib/utils";

interface AdjustmentRow {
  id: string;
  number: string;
  createdAt: string;
  customer: { name: string; phone?: string | null } | null;
  seller: string | null;
  priceApprovedBy: string | null;
  normalTotal: number;
  itemDiscount: number;
  priceDiscount: number; // rabais de tarif (prix plus bas que le prix de vente normal)
  totalDiscount: number; // > 0 : remise sur le total ; < 0 : majoration
  totalAmount: number;
  items: { name: string; quantity: number; unit?: string | null; pieceLength?: number | null; unitPrice: number; discount: number; priceDiscount: number; product: { unit: string } }[];
}
interface Adjustments {
  lineDiscounts: number;
  priceDiscounts: number;
  totalDiscounts: number;
  markups: number;
  belowMinimumCount: number;
  rows: AdjustmentRow[];
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Rabais par produit, remises sur le total, majorations et ventes sous le prix minimum.
export function AdjustmentsTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["accounting-adjustments", from, to],
    queryFn: async () =>
      (await api.get<Adjustments>("/accounting/adjustments", { params: { from: from || undefined, to: to ? `${to}T23:59:59` : undefined } })).data,
  });

  function exportCsv() {
    if (!data) return;
    downloadCsv(`rabais-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Date", "Vente", "Client", "Téléphone", "Vendeur", "Prix normal", "Rabais de tarif", "Rabais produits", "Rabais sur total", "Majoration", "Total facturé", "Sous le minimum autorisé par", "Détail"],
      ...data.rows.map((r) => [
        formatDateTime(r.createdAt),
        r.number,
        r.customer?.name ?? "Client comptant",
        r.customer?.phone ?? "",
        r.seller ?? "",
        r.normalTotal,
        r.priceDiscount,
        r.itemDiscount,
        r.totalDiscount > 0 ? r.totalDiscount : 0,
        r.totalDiscount < 0 ? -r.totalDiscount : 0,
        r.totalAmount,
        r.priceApprovedBy ?? "",
        r.items.map((it) => `${it.name} ${itemQtyText(it)} : -${it.priceDiscount + it.discount}`).join(" ; "),
      ]),
    ]);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label>Du</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <Label>Au</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!data?.rows.length}>
          <Download className="h-4 w-4" />
          Export Excel (CSV)
        </Button>
      </div>

      {isLoading || !data ? null : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            <StatCard label="Rabais de tarif" value={formatCurrency(data.priceDiscounts, currency)} icon={BadgePercent} tone="warning" />
            <StatCard label="Rabais saisis sur les produits" value={formatCurrency(data.lineDiscounts, currency)} icon={BadgePercent} tone="warning" />
            <StatCard label="Rabais sur le total" value={formatCurrency(data.totalDiscounts, currency)} icon={TrendingDown} tone="warning" />
            <StatCard label="Majorations" value={formatCurrency(data.markups, currency)} icon={TrendingUp} tone="success" />
            <StatCard label="Ventes sous le minimum" value={String(data.belowMinimumCount)} icon={ShieldCheck} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Détail des rabais et ajustements</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {!data.rows.length ? (
                <EmptyState icon={BadgePercent} title="Aucun rabais ni ajustement sur cette période" />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Vente</TableHead>
                      <TableHead>Client</TableHead>
                      <TableHead>Détail</TableHead>
                      <TableHead className="text-right">Prix normal</TableHead>
                      <TableHead className="text-right">Ajustement</TableHead>
                      <TableHead className="text-right">Facturé</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((r) => {
                      const diff = r.totalAmount - r.normalTotal;
                      return (
                        <TableRow key={r.id}>
                          <TableCell>
                            <div className="font-mono text-xs">{r.number}</div>
                            <div className="text-xs text-muted-foreground">{formatDateTime(r.createdAt)}</div>
                            {r.seller && <div className="text-xs text-muted-foreground">par {r.seller}</div>}
                          </TableCell>
                          <TableCell>
                            {r.customer ? (
                              <>
                                <div className="font-medium">{r.customer.name}</div>
                                {r.customer.phone && <div className="text-xs text-muted-foreground">{r.customer.phone}</div>}
                              </>
                            ) : (
                              <span className="text-muted-foreground">Client comptant</span>
                            )}
                          </TableCell>
                          <TableCell className="space-y-0.5 text-xs">
                            {r.items.map((it, i) => (
                              <div key={i}>
                                Rabais {it.name} ({itemQtyText(it)}) : <span className="font-medium">−{formatCurrency(it.priceDiscount + it.discount, currency)}</span>
                                {it.priceDiscount > 0 && it.discount > 0 && (
                                  <span className="text-muted-foreground">
                                    {" "}
                                    (tarif −{formatCurrency(it.priceDiscount, currency)}, saisi −{formatCurrency(it.discount, currency)})
                                  </span>
                                )}
                              </div>
                            ))}
                            {r.totalDiscount > 0.005 && (
                              <div>
                                Rabais sur le total : <span className="font-medium">−{formatCurrency(r.totalDiscount, currency)}</span>
                              </div>
                            )}
                            {r.totalDiscount < -0.005 && (
                              <div>
                                Majoration : <span className="font-medium">+{formatCurrency(-r.totalDiscount, currency)}</span>
                              </div>
                            )}
                            {r.priceApprovedBy && <div className="text-warning">Sous le prix minimum, autorisé par {r.priceApprovedBy}</div>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{formatCurrency(r.normalTotal, currency)}</TableCell>
                          <TableCell className={"text-right font-medium tabular-nums " + (diff < 0 ? "text-warning" : "text-success")}>
                            {diff < 0 ? "−" : "+"}
                            {formatCurrency(Math.abs(diff), currency)}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(r.totalAmount, currency)}</TableCell>
                        </TableRow>
                      );
                    })}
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
