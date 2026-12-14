import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Pencil, Search, BookOpen } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { formatCurrency, formatQty } from "@/lib/utils";
import { searchProducts } from "@/lib/productSearch";
import type { Product } from "@/types";
import type { PriceTier } from "@/pages/SalesPosPage";

// Onglet Catalogue de la caisse : les prix de chaque article, et un bouton pour l'ajouter à la vente.
// Les prix d'achat ne s'affichent que pour le propriétaire et le gérant.
export function PosCatalogTab({ products, priceLevel, onAdd }: { products: Product[]; priceLevel: PriceTier; onAdd: (p: Product) => void }) {
  const currency = useAuthStore((s) => s.user?.company?.currency) || "XOF";
  const role = useAuthStore((s) => s.user?.role);
  const isManager = role === "PROPRIETAIRE" || role === "GERANT" || role === "SUPER_ADMIN";
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState("");
  const [showCost, setShowCost] = useState(false);
  const money = (n: number | null | undefined) => (n == null ? "—" : formatCurrency(n, currency));

  // Familles = catégories présentes dans le catalogue
  const families = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of products) if (p.category) m.set(p.category.id, p.category.name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [products]);

  const rows = useMemo(() => {
    const inFamily = products.filter((p) => !family || p.categoryId === family);
    // Sans recherche : ordre alphabétique ; avec recherche : les plus pertinents d'abord
    if (!search.trim()) return [...inFamily].sort((a, b) => a.name.localeCompare(b.name));
    return searchProducts(inFamily, search);
  }, [products, search, family]);

  const costVisible = isManager && showCost;
  const highlight = (tier: PriceTier) => (priceLevel === tier ? "font-semibold text-primary" : "");

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <div>
              <Label>Chercher</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-9" placeholder="Nom, SKU ou code-barres…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <div>
              <Label>Famille</Label>
              <Select value={family} onChange={(e) => setFamily(e.target.value)}>
                <option value="">Toutes</option>
                {families.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
            {isManager && (
              <Button variant="outline" onClick={() => navigate("/produits?new=1")}>
                <Plus className="h-4 w-4" />
                Nouvel article
              </Button>
            )}
          </div>
          {isManager && (
            <label className="mt-3 flex w-fit items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={showCost} onChange={(e) => setShowCost(e.target.checked)} className="h-4 w-4 rounded border-input" />
              Afficher les prix d'achat
            </label>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {!rows.length ? (
            <EmptyState icon={BookOpen} title="Aucun article trouvé" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Article</th>
                    {costVisible && <th className="px-3 py-3 text-right font-medium">Prix d'achat</th>}
                    <th className="px-3 py-3 text-right font-medium">Prix de vente</th>
                    <th className="px-3 py-3 text-right font-medium">Grossiste</th>
                    <th className="px-3 py-3 text-right font-medium">Revendeur</th>
                    <th className="px-3 py-3 text-right font-medium">Stock</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className="border-b border-border last:border-0 hover:bg-accent/40">
                      <td className="min-w-[13rem] px-4 py-3">
                        <p className="font-medium">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.category?.name ?? "Sans famille"}
                          {p.soldByLength ? " · prix au mètre" : ` · par ${p.unit}`}
                        </p>
                        {p.altUnit && (
                          <p className="text-xs text-muted-foreground">
                            1 {p.altUnit} (= {formatQty(p.altUnitFactor ?? 1)} {p.unit}) : {money(p.altSellingPrice ?? p.sellingPrice * (p.altUnitFactor ?? 1))}
                            {p.altWholesalePrice != null && ` · gros ${money(p.altWholesalePrice)}`}
                            {p.altResellerPrice != null && ` · revendeur ${money(p.altResellerPrice)}`}
                          </p>
                        )}
                      </td>
                      {costVisible && <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{money(p.purchasePrice)}</td>}
                      <td className={"px-3 py-3 text-right tabular-nums " + highlight("VENTE")}>{money(p.sellingPrice)}</td>
                      <td className={"px-3 py-3 text-right tabular-nums " + highlight("GROSSISTE")}>{money(p.wholesalePrice)}</td>
                      <td className={"px-3 py-3 text-right tabular-nums " + highlight("REVENDEUR")}>{money(p.resellerPrice)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                        {formatQty(p.totalStock ?? 0)} {p.unit}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" onClick={() => onAdd(p)}>
                            <Plus className="h-3.5 w-3.5" />
                            Ajouter
                          </Button>
                          {isManager && (
                            <Button size="sm" variant="outline" onClick={() => navigate(`/produits?edit=${p.id}`)}>
                              <Pencil className="h-3.5 w-3.5" />
                              Modifier
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
            {rows.length} article(s). Les prix en couleur correspondent au niveau de prix choisi dans la vente.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
