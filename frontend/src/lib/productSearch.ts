// Recherche d'articles tolérante : accents, majuscules, fautes de frappe, abréviations, ordre des mots.
// Exemples : « pein bl » -> Peinture blanche ; « cimen 50 » -> Sac de ciment 50kg ;
// « marto » -> Marteau ; « tvis cruci » -> Tournevis cruciforme ; « tol 10/10 » -> TOL 10/10.
//
// Les dimensions restent d'un seul tenant (« 10/10 », « 4,5 », « 0.35 ») : « tol 10/10 » ne doit pas
// sortir « TOL 8/10 » avant « TOL 10/10 ». « 10 sur 10 » est compris comme « 10/10 ».

/** Minuscules sans accents ; « 4,5 » -> « 4.5 », « 10 sur 10 » -> « 10/10 », « 10 / 10 » -> « 10/10 ». */
export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d)\s*,\s*(\d)/g, "$1.$2")
    .replace(/(\d)\s*(?:\/|sur)\s*(\d)/g, "$1/$2")
    .trim();
}

/** Mots : suites de lettres, ou nombres avec leurs séparateurs (10/10, 4.5). « 50kg » -> « 50 », « kg ». */
function words(s: string): string[] {
  return normalizeText(s).match(/[a-z]+|\d+(?:[./]\d+)*/g) ?? [];
}

const isNumber = (t: string) => /^\d/.test(t);
const digitsOnly = (t: string) => t.replace(/\D/g, "");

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
  if (isNumber(t) || isNumber(w)) {
    if (!isNumber(t) || !isNumber(w)) return 0;
    // « 10 » trouve « 10/10 » ou « 10.5 », mais pas « 100 » ; « 1010 » trouve « 10/10 »
    if (w.startsWith(t + "/") || w.startsWith(t + ".")) return 70;
    if (digitsOnly(t).length >= 3 && digitsOnly(w) === digitsOnly(t)) return 90;
    if (w.endsWith("/" + t)) return 25; // « 10 » dans « 8/10 » : possible, mais loin derrière
    return 0;
  }
  if (w.startsWith(t)) return 85;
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
  const score = scoreWords(words(query), haystack);
  if (score) return score;
  // « tol 10 10 » tapé avec un espace : on essaie aussi « tol 10/10 »
  const q = words(query);
  const merged: string[] = [];
  for (const t of q) {
    const last = merged[merged.length - 1];
    if (last && isNumber(last) && isNumber(t) && !last.includes("/") && !t.includes("/")) merged[merged.length - 1] = `${last}/${t}`;
    else merged.push(t);
  }
  return merged.length < q.length ? scoreWords(merged, haystack) : 0;
}

function scoreWords(q: string[], haystack: string): number {
  if (!q.length) return 1;
  const ws = words(haystack);
  // Chaque mot de l'article ne sert qu'une fois (« 10 10 » demande deux « 10 »).
  // Les mots tapés les plus longs choisissent d'abord.
  const used = new Set<number>();
  let total = 0;
  for (const t of [...q].sort((a, b) => b.length - a.length)) {
    let best = 0;
    let bestIdx = -1;
    ws.forEach((w, i) => {
      if (used.has(i)) return;
      const sc = tokenScore(t, w);
      if (sc > best) {
        best = sc;
        bestIdx = i;
      }
    });
    // Saisie collée (« peinturebla ») : on tente aussi le texte entier sans espaces
    if (!best && !isNumber(t) && t.length >= 4 && ws.join("").includes(t)) best = 40;
    if (!best) return 0;
    if (bestIdx >= 0) used.add(bestIdx);
    total += best;
  }
  // Mots tapés dans le bon ordre et collés dans le nom (« tol 10/10 » dans « TOL 10/10 ») : bonus
  const nq = q.join(" ");
  const nh = ws.join(" ");
  if (nh === nq) total += 300;
  else if (nh.startsWith(nq)) total += 150;
  else if (` ${nh} `.includes(` ${nq} `)) total += 100;
  // Les mots de l'article qui ne correspondent à rien éloignent un peu le résultat
  return total - (ws.length - used.size) * 2;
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
      const otherScore = nameScore ? 0 : searchScore(q, [p.name, p.sku, p.barcode ?? "", p.category?.name ?? "", p.brand?.name ?? ""].join(" "));
      return { p, score: nameScore ? nameScore + 50 : otherScore };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.name.length - b.p.name.length)
    .map((x) => x.p);
}
