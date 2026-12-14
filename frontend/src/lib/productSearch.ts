// Recherche d'articles tolérante : accents, majuscules, fautes de frappe, abréviations, ordre des mots.
// Exemples : « pein bl » -> Peinture blanche ; « cimen 50 » -> Sac de ciment 50kg ;
// « marto » -> Marteau ; « tvis cruci » -> Tournevis cruciforme ; « pnt » -> Peinture.

/** Minuscules sans accents ni ponctuation, chiffres et lettres séparés (« 50kg » -> « 50 kg »). */
export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function words(s: string): string[] {
  return normalizeText(s).split(" ").filter(Boolean);
}

// Distance d'édition (fautes de frappe), arrêtée dès qu'elle dépasse max
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// Abréviation : les lettres du mot tapé se retrouvent dans l'ordre (« pnt » dans « peinture »)
function isAbbreviation(t: string, w: string): boolean {
  if (t.length < 2 || t[0] !== w[0]) return false;
  let i = 0;
  for (const c of w) if (c === t[i]) i++;
  return i === t.length;
}

// Note d'un mot tapé face à un mot de l'article (0 = aucun rapport)
function tokenScore(t: string, w: string): number {
  if (w === t) return 100;
  if (w.startsWith(t)) return 85;
  if (/^\d+$/.test(t)) return 0; // les nombres doivent correspondre exactement ou par le début
  if (t.length >= 3 && w.includes(t)) return 65;
  if (isAbbreviation(t, w)) return 45;
  if (t.length >= 4) {
    const max = t.length >= 7 ? 2 : 1;
    // faute sur le mot entier, ou sur le début du mot (saisie en cours)
    if (editDistance(t, w, max) <= max || editDistance(t, w.slice(0, t.length), max) <= max) return 35;
  }
  return 0;
}

/** Note d'un texte pour une recherche ; 0 si un des mots tapés ne correspond à rien. */
export function searchScore(query: string, haystack: string): number {
  const q = words(query);
  if (!q.length) return 1;
  const ws = words(haystack);
  // Saisie collée (« peinturebla ») : on tente aussi le texte entier sans espaces
  const joined = ws.join("");
  let total = 0;
  for (const t of q) {
    let best = 0;
    for (const w of ws) best = Math.max(best, tokenScore(t, w));
    if (!best && t.length >= 4 && joined.includes(t)) best = 40;
    if (!best) return 0;
    total += best;
  }
  return total;
}

interface Searchable {
  name: string;
  sku: string;
  barcode?: string | null;
  category?: { name: string } | null;
  brand?: { name: string } | null;
}

/** Articles qui correspondent à la recherche, les plus pertinents d'abord. */
export function searchProducts<T extends Searchable>(products: T[], query: string): T[] {
  const q = query.trim();
  if (!q) return products;
  // Code-barres ou SKU exact : résultat direct
  const exact = products.filter((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase());
  if (exact.length) return exact;
  return products
    .map((p) => {
      // Le nom compte le plus ; SKU, famille et marque aident aussi
      const nameScore = searchScore(q, p.name);
      const otherScore = searchScore(q, [p.name, p.sku, p.barcode ?? "", p.category?.name ?? "", p.brand?.name ?? ""].join(" "));
      return { p, score: nameScore ? nameScore + 10 : otherScore };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.name.length - b.p.name.length)
    .map((x) => x.p);
}
