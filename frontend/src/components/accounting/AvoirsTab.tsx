import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PiggyBank, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatDate, formatDateTime, paymentLabel } from "@/lib/utils";
import { MOVE_LABELS, closingView, periodText, printClosing, todayLocal, type CashClosing } from "@/lib/cash";
import type { Company } from "@/types";

interface AvoirsData {
  totalHeld: number;
  holders: { id: string; name: string; phone?: string | null; credit: number }[];
  period: { deposits: number; used: number; refunded: number; returned: number };
  moves: { id: string; time: string; customer: string | null; type: string; amount: number; method?: string | null; note?: string | null; by?: string | null }[];
}

const monthStart = () => todayLocal().slice(0, 8) + "01";
function range(from: string, to: string) {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  return { from: new Date(y1, m1 - 1, d1).toISOString(), to: new Date(y2, m2 - 1, d2 + 1).toISOString() };
}

function PeriodPicker({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <Label>Du</Label>
        <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-auto" />
      </div>
      <div>
        <Label>Au</Label>
        <Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-auto" />
      </div>
    </div>
  );
}

// Avoirs : l'argent que les clients ont déposé d'avance (la boutique le leur doit en marchandises)
export function AvoirsTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayLocal());
  const { data } = useQuery({
    queryKey: ["accounting-avoirs", from, to],
    queryFn: async () => (await api.get<AvoirsData>("/accounting/avoirs", { params: range(from, to) })).data,
  });

  return (
    <div className="space-y-4">
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Avoirs détenus (à servir)" value={money(data.totalHeld)} strong />
            <Tile label="Déposés sur la période" value={money(data.period.deposits)} />
            <Tile label="Dépensés en articles" value={money(data.period.used - data.period.returned)} />
            <Tile label="Remboursés" value={money(data.period.refunded)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card className="self-start">
              <CardContent className="pt-5">
                <h3 className="mb-2 font-semibold">Clients avec un avoir</h3>
                {!data.holders.length ? (
                  <EmptyState icon={PiggyBank} title="Aucun avoir en cours" />
                ) : (
                  data.holders.map((c) => (
                    <div key={c.id} className="flex justify-between gap-2 border-b border-border py-2 text-sm last:border-0">
                      <span>
                        <span className="font-medium">{c.name}</span>
                        {c.phone && <span className="text-xs text-muted-foreground"> · {c.phone}</span>}
                      </span>
                      <span className="font-semibold tabular-nums text-success">{money(c.credit)}</span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
            <Card className="self-start">
              <CardContent className="space-y-3 pt-5">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <h3 className="font-semibold">Mouvements</h3>
                  <PeriodPicker from={from} to={to} setFrom={setFrom} setTo={setTo} />
                </div>
                {!data.moves.length ? (
                  <p className="text-sm text-muted-foreground">Aucun mouvement sur la période.</p>
                ) : (
                  <div className="max-h-[60vh] overflow-y-auto scrollbar-thin">
                    {data.moves.map((m) => {
                      const plus = m.type === "DEPOT" || m.type === "ANNULATION";
                      return (
                        <div key={m.id} className="flex justify-between gap-3 border-b border-border py-2 text-sm last:border-0">
                          <div>
                            <p className="font-medium">
                              {m.customer ?? "—"} · {MOVE_LABELS[m.type] ?? m.type}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {formatDateTime(m.time)}
                              {m.method ? ` · ${paymentLabel(m.method)}` : ""}
                              {m.by ? ` · ${m.by}` : ""}
                              {m.note ? ` · ${m.note}` : ""}
                            </p>
                          </div>
                          <span className={"shrink-0 font-semibold tabular-nums " + (plus ? "text-success" : "text-warning")}>
                            {plus ? "+" : "−"}
                            {money(m.amount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// Arrêts de compte enregistrés à la caisse
export function ClosingsTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayLocal());
  const { data } = useQuery({
    queryKey: ["cash-closings", from, to],
    queryFn: async () => (await api.get<CashClosing[]>("/cash/closings", { params: range(from, to) })).data,
  });
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });

  return (
    <div className="space-y-4">
      <PeriodPicker from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <Card>
        <CardContent className="p-0">
          {!data?.length ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Aucun arrêt de compte sur la période.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Arrêt / période</th>
                    <th className="px-3 py-3 font-medium">Fait par</th>
                    <th className="px-3 py-3 text-right font-medium">Cash remis</th>
                    <th className="px-3 py-3 text-right font-medium">À remettre</th>
                    <th className="px-3 py-3 text-right font-medium">Remis au patron</th>
                    <th className="px-3 py-3 text-right font-medium">Écart</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {data.map((c) => (
                    <tr key={c.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <p className="whitespace-nowrap font-medium">{formatDate(c.createdAt)}</p>
                        <p className="whitespace-nowrap text-xs text-muted-foreground">{periodText({ from: c.dayStart, to: c.dayEnd })}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">{c.userName}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(c.totalCollected)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{money(c.expectedCash)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{money(c.countedCash)}</td>
                      <td className={"px-3 py-3 text-right font-semibold tabular-nums " + (Math.abs(c.difference) < 0.005 ? "text-success" : c.difference < 0 ? "text-destructive" : "text-warning")}>
                        {Math.abs(c.difference) < 0.005 ? "juste" : `${c.difference < 0 ? "−" : "+"}${money(Math.abs(c.difference))}`}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="outline" onClick={() => {
                            const v = closingView(c);
                            if (company && v) printClosing(company, v);
                          }}>
                          <Printer className="h-3.5 w-3.5" />
                          Imprimer
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Tile({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Card>
      <CardContent className="pt-5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className={"font-display text-2xl font-bold tabular-nums " + (strong ? "text-primary" : "")}>{value}</p>
      </CardContent>
    </Card>
  );
}
