import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Printer } from "lucide-react";
import toast from "react-hot-toast";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency, formatDateTime, paymentLabel } from "@/lib/utils";
import { DENOMINATIONS, closingLines, closingText, closingView, dayRange, periodText, printClosing, todayLocal, toRemitOf, type CashClosing, type CashDay, type ClosingView } from "@/lib/cash";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Company } from "@/types";

type CashData = CashDay & { closings: CashClosing[]; since?: string; now?: string };

// day = "" : compte en cours (tout ce qui s'est passé depuis le dernier arrêt de compte)
function useCashDay(day: string) {
  return useQuery({
    queryKey: ["cash-day", day],
    queryFn: async () =>
      day
        ? (await api.get<CashData>("/cash/day", { params: dayRange(day) })).data
        : (await api.get<CashData>("/cash/current", { params: { dayStart: dayRange(todayLocal()).from } })).data,
    refetchInterval: day ? 60000 : 30000,
  });
}

function DayPicker({ day, setDay, since }: { day: string; setDay: (d: string) => void; since?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-md bg-secondary p-0.5 text-xs">
        <button type="button" onClick={() => setDay("")} className={"rounded px-3 py-1.5 font-medium " + (!day ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
          Compte en cours
        </button>
        <button type="button" onClick={() => setDay(day || todayLocal())} className={"rounded px-3 py-1.5 font-medium " + (day ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
          Une journée
        </button>
      </div>
      {day ? (
        <Input type="date" value={day} max={todayLocal()} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-9 w-auto" />
      ) : (
        since && <span className="text-xs text-muted-foreground">depuis le dernier arrêt : {formatDateTime(since)}</span>
      )}
    </div>
  );
}

// ------------------------------ Cash remis ------------------------------
// Tout l'argent entré dans la caisse sur la journée : ventes + crédits payés + avoirs déposés.
export function PosCashTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const [day, setDay] = useState("");
  const { data } = useCashDay(day);

  return (
    <div className="space-y-4">
      <DayPicker day={day} setDay={setDay} since={data?.since} />
      {data && (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-end justify-between gap-4 pt-5">
              <div>
                <p className="text-sm text-muted-foreground">Cash remis — total entré dans la caisse</p>
                <p className="font-display text-4xl font-bold tabular-nums text-primary">{money(data.totals.total)}</p>
                <p className="text-xs text-muted-foreground">{data.salesCount} vente(s) {day ? "ce jour" : "depuis le dernier arrêt"}</p>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
                <Stat label="Ventes" value={money(data.totals.sales)} />
                <Stat label="Crédits payés" value={money(data.totals.debts)} />
                <Stat label="Avoirs déposés" value={money(data.totals.deposits)} />
                <Stat label="Avoirs rendus" value={data.totals.refunds > 0 ? `− ${money(data.totals.refunds)}` : money(0)} />
                {(data.totals.returns ?? 0) > 0 && <Stat label="Retours remboursés" value={`− ${money(data.totals.returns!)}`} />}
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
                {(data.cash.returns ?? 0) > 0 && <Row label="− Retours remboursés en espèces" value={money(data.cash.returns!)} />}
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
                {(data.exchangeUsed ?? 0) > 0 && (
                  <p className="text-muted-foreground">Ventes payées par un échange (produits rapportés) : {money(data.exchangeUsed!)}. Pas d'argent entré.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------ Arrêt de compte ------------------------------
// Montant à remettre au patron (ventes encaissées + crédits payés + avoirs - dépenses), montant remis,
// écart. Le comptage des billets est facultatif et remplit le montant remis.
export function PosClosingTab() {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const money = (n: number) => formatCurrency(n, currency);
  const queryClient = useQueryClient();
  const { data } = useCashDay("");
  const role = useAuthStore((s) => s.user?.role);
  const canClose = role === "PROPRIETAIRE" || role === "GERANT" || role === "SUPER_ADMIN";
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { data: company } = useQuery({ queryKey: ["settings"], queryFn: async () => (await api.get<Company>("/settings")).data });
  const [remittedText, setRemittedText] = useState("");
  const [note, setNote] = useState("");
  const [countOpen, setCountOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});

  const n = (k: string) => {
    const v = Number(counts[k] || 0);
    return Number.isInteger(v) && v >= 0 ? v : 0;
  };
  const billets = DENOMINATIONS.reduce((s, d) => s + d.value * n(d.key), 0);
  const nonCash = (data?.byMethod ?? []).filter((l) => l.method !== "ESPECES").reduce((s, l) => s + l.total, 0);
  const toRemit = data ? toRemitOf(data) : 0;
  const remittedNum = Number(remittedText.replace(/\s/g, "").replace(",", "."));
  const remitted = remittedText.trim() !== "" && Number.isFinite(remittedNum) && remittedNum >= 0 ? remittedNum : null;
  const diff = remitted != null ? Math.round((remitted - toRemit) * 100) / 100 : null;
  const countsPayload = () => {
    const p: Record<string, number> = {};
    for (const d of DENOMINATIONS) if (n(d.key) > 0) p[d.key] = n(d.key);
    return p;
  };
  const period = data?.since ? { from: data.since, to: data.now ?? new Date().toISOString() } : undefined;
  const view = (): ClosingView | null =>
    data ? { day: new Date(), period, data, remitted, counts: countsPayload(), note: note.trim() || null } : null;

  const save = useMutation({
    mutationFn: async () =>
      (
        await api.post<CashClosing>("/cash/closings", {
          since: data?.since,
          dayStart: dayRange(todayLocal()).from,
          remitted,
          counts: countsPayload(),
          note: note.trim() || null,
        })
      ).data,
    onSuccess: (closing) => {
      toast.success("Arrêt de compte confirmé : les prochaines ventes vont dans le compte suivant");
      setConfirmOpen(false);
      setRemittedText("");
      setNote("");
      setCounts({});
      setCountOpen(false);
      queryClient.invalidateQueries({ queryKey: ["cash-day"] });
      queryClient.invalidateQueries({ queryKey: ["cash-closings"] });
      const v = closingView(closing);
      if (company && v) printClosing(company, v);
    },
  });

  async function copy() {
    const v = view();
    if (!v || !company) return;
    try {
      await navigator.clipboard.writeText(closingText(company, v));
      toast.success("Arrêt copié : collez-le dans un message au patron");
    } catch {
      toast.error("Copie impossible sur cet appareil.");
    }
  }
  function print() {
    const v = view();
    if (v && company) printClosing(company, v);
  }

  const today = new Date().toLocaleDateString("fr-FR");
  return (
    <div className="space-y-4">
      {data?.since && (
        <p className="text-sm text-muted-foreground">
          Compte en cours depuis le {formatDateTime(data.since)} (dernier arrêt ou début de journée). Tout ce qui est vendu avant le prochain arrêt est dans ce compte.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------------- Arrêt de caisse ---------------- */}
        <Card className="self-start">
          <CardContent className="space-y-3 pt-5">
            <div>
              <h2 className="font-display text-lg font-semibold">
                Arrêt de caisse du {today}
              </h2>
              <p className="text-xs text-muted-foreground">
                Règle : ventes encaissées + crédits payés + avoirs déposés − dépenses = montant à remettre.
              </p>
            </div>
            {data && (
              <div className="overflow-hidden rounded-md border border-border text-sm">
                {closingLines(data).map((l) => (
                  <div
                    key={l.label}
                    className={
                      "flex justify-between border-b border-border px-3 last:border-0 " +
                      (l.kind === "sub"
                        ? "py-2 pl-6 text-muted-foreground"
                        : l.kind === "total"
                        ? "bg-secondary/60 py-3 font-bold"
                        : "bg-secondary/30 py-2.5 font-semibold")
                    }
                  >
                    <span>{l.label}</span>
                    <span className={"tabular-nums " + (l.kind === "total" ? "text-lg text-primary" : "")}>{money(l.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            {data && (
              <div className="space-y-0.5 text-right text-xs text-muted-foreground">
                <p>Pour information : ventes à crédit du jour {money(data.creditSales ?? 0)}</p>
                {data.avoirUsed > 0 && <p>Ventes payées avec un avoir (déjà encaissé) : {money(data.avoirUsed)}</p>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ---------------- Remise au patron ---------------- */}
        <Card className="self-start">
          <CardContent className="space-y-3 pt-5">
            <h2 className="font-display text-lg font-semibold">Remise au patron</h2>
            <div>
              <Label>Montant remis au patron</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={remittedText}
                onChange={(e) => /^[\d\s]*[.,]?\d*$/.test(e.target.value) && setRemittedText(e.target.value)}
                placeholder={`ex. ${toRemit.toLocaleString("fr-FR")}`}
                className="h-11 text-lg tabular-nums"
              />
            </div>
            <div
              className={
                "rounded-lg p-4 text-center " +
                (diff == null
                  ? "bg-primary/10"
                  : Math.abs(diff) < 0.005
                  ? "bg-success/15 text-success"
                  : diff < 0
                  ? "bg-destructive/15 text-destructive"
                  : "bg-warning/15 text-warning")
              }
            >
              <p className="text-sm">Écart</p>
              <p className="font-display text-3xl font-bold tabular-nums">
                {diff == null ? "—" : Math.abs(diff) < 0.005 ? "0" : `${diff < 0 ? "−" : "+"}${money(Math.abs(diff))}`}
              </p>
              <p className="text-sm">
                {diff == null
                  ? `Saisissez le montant remis (attendu : ${money(toRemit)})`
                  : Math.abs(diff) < 0.005
                  ? "Caisse juste"
                  : diff < 0
                  ? "Manque dans la caisse"
                  : "Surplus dans la caisse"}
              </p>
            </div>

            <div className="rounded-md border border-border">
              <button type="button" onClick={() => setCountOpen((o) => !o)} className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium">
                <span>Compter les billets (facultatif)</span>
                <span className="text-muted-foreground">{countOpen ? "▲" : "▼"}</span>
              </button>
              {countOpen && (
                <div className="space-y-2 border-t border-border p-3">
                  {DENOMINATIONS.map((dn) => (
                    <div key={dn.key} className="flex items-center gap-2">
                      <span className="w-24 shrink-0 whitespace-nowrap text-sm">
                        <span className="text-xs text-muted-foreground">{dn.kind}</span> <span className="font-semibold tabular-nums">{dn.value.toLocaleString("fr-FR")}</span>
                      </span>
                      <span className="text-muted-foreground">×</span>
                      <Input
                        type="text"
                        inputMode="numeric"
                        value={counts[dn.key] ?? ""}
                        onChange={(e) => /^\d*$/.test(e.target.value) && setCounts((c) => ({ ...c, [dn.key]: e.target.value }))}
                        onFocus={(e) => e.target.select()}
                        placeholder="0"
                        aria-label={`Nombre de ${dn.kind.toLowerCase()}s de ${dn.value}`}
                        className="h-8 w-16 px-2 text-center tabular-nums"
                      />
                      <span className="ml-auto whitespace-nowrap text-sm tabular-nums text-muted-foreground">{n(dn.key) ? money(dn.value * n(dn.key)) : ""}</span>
                    </div>
                  ))}
                  <div className="space-y-0.5 border-t border-border pt-2 text-sm">
                    <Row label="Billets et pièces" value={money(billets)} strong />
                    {nonCash > 0 && <Row label="+ Mobile money et autres" value={money(nonCash)} />}
                  </div>
                  <Button type="button" size="sm" variant="outline" className="w-full" disabled={billets <= 0} onClick={() => setRemittedText(String(Math.round((billets + nonCash) * 100) / 100))}>
                    Utiliser ce comptage : {money(billets + nonCash)}
                  </Button>
                </div>
              )}
            </div>

            <div>
              <Label>Remarque</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="facultatif (ex. explication d'un écart)" maxLength={500} />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Button className="sm:col-span-3" size="lg" disabled={!data || remitted == null || !canClose} onClick={() => setConfirmOpen(true)}>
                Arrêt de compte
              </Button>
              {!canClose ? (
                <p className="text-xs text-muted-foreground sm:col-span-3">Seul le gérant ou le propriétaire peut faire l'arrêt de compte.</p>
              ) : (
                remitted == null && <p className="text-xs text-muted-foreground sm:col-span-3">Saisissez d'abord le montant remis au patron.</p>
              )}
              <Button variant="outline" disabled={!data} onClick={copy}>
                <Copy className="h-4 w-4" />
                Copier l'arrêt
              </Button>
              <Button variant="outline" className="sm:col-span-2" disabled={!data} onClick={print}>
                <Printer className="h-4 w-4" />
                Imprimer
              </Button>
            </div>

            {!!data?.closings.length && (
              <div className="space-y-1 border-t border-border pt-3 text-sm">
                <p className="font-semibold">Derniers arrêts</p>
                {data.closings.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 py-1">
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(c.createdAt)} · {c.userName} · remis {money(c.countedCash)} sur {money(c.expectedCash)} ·{" "}
                      <span className={Math.abs(c.difference) < 0.005 ? "text-success" : c.difference < 0 ? "text-destructive" : "text-warning"}>
                        {Math.abs(c.difference) < 0.005 ? "juste" : `${c.difference < 0 ? "manque" : "surplus"} ${money(Math.abs(c.difference))}`}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label="Réimprimer"
                      onClick={() => {
                        const v = closingView(c);
                        if (company && v) printClosing(company, v);
                      }}
                    >
                      <Printer className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <Dialog open={confirmOpen} onOpenChange={(o) => !save.isPending && setConfirmOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmer l'arrêt de compte ?</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            {period && <p className="text-muted-foreground">Compte {periodText(period)}</p>}
            <Row label="Montant à remettre" value={money(toRemit)} strong />
            <Row label="Montant remis au patron" value={remitted != null ? money(remitted) : "—"} />
            {diff != null && (
              <Row
                label={Math.abs(diff) < 0.005 ? "Écart" : diff < 0 ? "Manque" : "Surplus"}
                value={Math.abs(diff) < 0.005 ? "aucun" : money(Math.abs(diff))}
                strong
              />
            )}
            <p className="rounded-md bg-warning/10 p-2 text-warning">
              Après confirmation, ce compte est fermé : tout ce qui sera vendu ensuite ira dans le compte suivant (celui du lendemain).
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={() => setConfirmOpen(false)}>
              Annuler
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              Confirmer l'arrêt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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

