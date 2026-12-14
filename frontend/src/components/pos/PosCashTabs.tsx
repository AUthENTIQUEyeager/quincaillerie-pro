import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency, formatDateTime, paymentLabel } from "@/lib/utils";
import { DENOMINATIONS, dayRange, printClosing, todayLocal, type CashClosing, type CashDay } from "@/lib/cash";
import type { Company } from "@/types";

function useCashDay(day: string) {
  return useQuery({
    queryKey: ["cash-day", day],
    queryFn: async () => (await api.get<CashDay & { closings: CashClosing[] }>("/cash/day", { params: dayRange(day) })).data,
    refetchInterval: 60000,
  });
}

function DayPicker({ day, setDay }: { day: string; setDay: (d: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Label className="mb-0">Journée</Label>
      <Input type="date" value={day} max={todayLocal()} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-9 w-auto" />
    </div>
  );
}

// ------------------------------ Cash remis ------------------------------
// Tout l'argent entré dans la caisse sur la journée : ventes + crédits payés + avoirs déposés.
export function PosCashTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const [day, setDay] = useState(todayLocal());
  const { data } = useCashDay(day);

  return (
    <div className="space-y-4">
      <DayPicker day={day} setDay={setDay} />
      {data && (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-end justify-between gap-4 pt-5">
              <div>
                <p className="text-sm text-muted-foreground">Cash remis — total entré dans la caisse</p>
                <p className="font-display text-4xl font-bold tabular-nums text-primary">{money(data.totals.total)}</p>
                <p className="text-xs text-muted-foreground">{data.salesCount} vente(s) ce jour</p>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
                <Stat label="Ventes" value={money(data.totals.sales)} />
                <Stat label="Crédits payés" value={money(data.totals.debts)} />
                <Stat label="Avoirs déposés" value={money(data.totals.deposits)} />
                <Stat label="Avoirs rendus" value={data.totals.refunds > 0 ? `− ${money(data.totals.refunds)}` : money(0)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Mode</th>
                      <th className="px-3 py-3 text-right font-medium">Ventes</th>
                      <th className="px-3 py-3 text-right font-medium">Crédits payés</th>
                      <th className="px-3 py-3 text-right font-medium">Avoirs déposés</th>
                      <th className="px-3 py-3 text-right font-medium">Avoirs rendus</th>
                      <th className="px-4 py-3 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!data.byMethod.length && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                          Aucun encaissement ce jour.
                        </td>
                      </tr>
                    )}
                    {data.byMethod.map((l) => (
                      <tr key={l.method} className="border-b border-border">
                        <td className="px-4 py-3 font-medium">{paymentLabel(l.method)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(l.sales)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(l.debts)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(l.deposits)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{l.refunds > 0 ? `− ${money(l.refunds)}` : "—"}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(l.total)}</td>
                      </tr>
                    ))}
                    {data.byMethod.length > 0 && (
                      <tr className="bg-secondary/40 font-semibold">
                        <td className="px-4 py-3">Total</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(data.totals.sales)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(data.totals.debts)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(data.totals.deposits)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{data.totals.refunds > 0 ? `− ${money(data.totals.refunds)}` : "—"}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-primary">{money(data.totals.total)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardContent className="space-y-1 pt-5 text-sm">
                <h3 className="mb-2 font-semibold">Espèces dans la caisse</h3>
                <Row label="Espèces reçues" value={money(data.cash.received)} />
                {data.cash.expenses > 0 && <Row label="− Dépenses" value={money(data.cash.expenses)} />}
                {data.cash.supplierPaid > 0 && <Row label="− Fournisseurs payés en espèces" value={money(data.cash.supplierPaid)} />}
                {data.cash.refunds > 0 && <Row label="− Avoirs rendus en espèces" value={money(data.cash.refunds)} />}
                <div className="flex justify-between border-t border-border pt-2 font-semibold">
                  <span>Espèces attendues</span>
                  <span className="tabular-nums">{money(data.cash.expected)}</span>
                </div>
                <p className="pt-1 text-xs text-muted-foreground">À vérifier dans l'onglet « Arrêt de compte » en comptant les billets.</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="space-y-1 pt-5 text-sm">
                <h3 className="mb-2 font-semibold">Bon à savoir</h3>
                <p className="text-muted-foreground">
                  Les ventes payées avec un avoir ({money(data.avoirUsed)} ce jour) ne sont pas dans le cash remis : l'argent est déjà entré le jour du dépôt.
                </p>
                <p className="text-muted-foreground">Les ventes à crédit n'y sont pas non plus : elles y entreront le jour où le client paiera.</p>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------ Arrêt de compte ------------------------------
// Comptage des billets et pièces, comparé aux espèces attendues ; enregistré et imprimé.
export function PosClosingTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const queryClient = useQueryClient();
  const [day, setDay] = useState(todayLocal());
  const { data } = useCashDay(day);
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");

  const n = (k: string) => {
    const v = Number(counts[k] || 0);
    return Number.isInteger(v) && v >= 0 ? v : 0;
  };
  const counted = DENOMINATIONS.reduce((s, d) => s + d.value * n(d.key), 0);
  const expected = data?.cash.expected ?? 0;
  const diff = Math.round((counted - expected) * 100) / 100;
  const others = (data?.byMethod ?? []).filter((l) => l.method !== "ESPECES");

  const save = useMutation({
    mutationFn: async () => {
      const payload: Record<string, number> = {};
      for (const d of DENOMINATIONS) if (n(d.key) > 0) payload[d.key] = n(d.key);
      return (await api.post<CashClosing>("/cash/closings", { ...dayRange(day), counts: payload, note: note.trim() || null })).data;
    },
    onSuccess: (closing) => {
      toast.success("Arrêt de compte enregistré");
      if (company) printClosing(company, closing);
      setCounts({});
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["cash-day"] });
      queryClient.invalidateQueries({ queryKey: ["cash-closings"] });
    },
  });

  return (
    <div className="space-y-4">
      <DayPicker day={day} setDay={setDay} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="self-start">
          <CardContent className="space-y-3 pt-5">
            <h2 className="font-display text-lg font-semibold">Billets et pièces comptés</h2>
            <div className="grid gap-2 2xl:grid-cols-2">
              {DENOMINATIONS.map((d) => (
                <div key={d.key} className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5">
                  <span className="w-24 shrink-0 whitespace-nowrap text-sm">
                    <span className="text-xs text-muted-foreground">{d.kind}</span> <span className="font-semibold tabular-nums">{d.value.toLocaleString("fr-FR")}</span>
                  </span>
                  <span className="text-muted-foreground">×</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={counts[d.key] ?? ""}
                    onChange={(e) => /^\d*$/.test(e.target.value) && setCounts((c) => ({ ...c, [d.key]: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                    placeholder="0"
                    aria-label={`Nombre de ${d.kind.toLowerCase()}s de ${d.value}`}
                    className="h-8 w-16 px-2 text-center tabular-nums"
                  />
                  <span className="ml-auto whitespace-nowrap text-sm tabular-nums text-muted-foreground">{n(d.key) ? money(d.value * n(d.key)) : ""}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="self-start lg:sticky lg:top-20">
          <CardContent className="space-y-3 pt-5 text-sm">
            <h2 className="font-display text-lg font-semibold">Arrêt de compte</h2>
            <Row label="Espèces comptées" value={money(counted)} strong />
            <Row label="Espèces attendues" value={money(expected)} />
            <div className={"flex items-center justify-between rounded-md p-2 font-semibold " + (Math.abs(diff) < 0.005 ? "bg-success/10 text-success" : diff < 0 ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning")}>
              <span>{Math.abs(diff) < 0.005 ? "Caisse juste" : diff < 0 ? "Manque" : "Surplus"}</span>
              <span className="tabular-nums">{money(Math.abs(diff))}</span>
            </div>
            <div className="space-y-1 border-t border-border pt-3">
              <p className="font-semibold">Autres sommes reçues</p>
              {!others.length && <p className="text-muted-foreground">Aucune (mobile money, virement, carte).</p>}
              {others.map((l) => (
                <Row key={l.method} label={paymentLabel(l.method)} value={money(l.total)} />
              ))}
            </div>
            <div className="flex justify-between border-t border-border pt-3 font-semibold">
              <span>Cash remis (tous modes)</span>
              <span className="tabular-nums text-primary">{money(data?.totals.total ?? 0)}</span>
            </div>
            <div>
              <Label>Note</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="facultatif (ex. explication d'un écart)" maxLength={500} />
            </div>
            <Button className="w-full" size="lg" loading={save.isPending} disabled={!data} onClick={() => save.mutate()}>
              <Printer className="h-4 w-4" />
              Enregistrer et imprimer l'arrêt
            </Button>

            {!!data?.closings.length && (
              <div className="space-y-1 border-t border-border pt-3">
                <p className="font-semibold">Arrêts déjà faits ce jour</p>
                {data.closings.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 py-1">
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(c.createdAt)} · {c.userName} ·{" "}
                      <span className={Math.abs(c.difference) < 0.005 ? "text-success" : c.difference < 0 ? "text-destructive" : "text-warning"}>
                        {Math.abs(c.difference) < 0.005 ? "juste" : `${c.difference < 0 ? "manque" : "surplus"} ${money(Math.abs(c.difference))}`}
                      </span>
                    </span>
                    <Button size="sm" variant="outline" onClick={() => company && printClosing(company, c)} aria-label="Réimprimer">
                      <Printer className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
    </div>
  );
}
function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={"flex justify-between " + (strong ? "font-semibold" : "")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

