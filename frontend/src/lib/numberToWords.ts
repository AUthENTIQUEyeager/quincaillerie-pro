// Montant en lettres, en français (ex. 60300 → « soixante mille trois cents »).
const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante"];

// 0 à 99 ; `final` = le mot termine le nombre (quatre-vingts prend son « s »)
function below100(n: number, final: boolean): string {
  if (n < 17) return UNITS[n];
  if (n < 20) return "dix-" + UNITS[n - 10];
  if (n < 70) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    if (u === 0) return TENS[t];
    return TENS[t] + (u === 1 ? " et un" : "-" + UNITS[u]);
  }
  if (n < 80) {
    const u = n - 60;
    return n === 71 ? "soixante et onze" : "soixante-" + below100(u, false);
  }
  if (n === 80) return final ? "quatre-vingts" : "quatre-vingt";
  return "quatre-vingt-" + below100(n - 80, false);
}

// 0 à 999
function below1000(n: number, final: boolean): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let out = "";
  if (h > 0) {
    out = h === 1 ? "cent" : UNITS[h] + " cent";
    if (r === 0 && h > 1 && final) out += "s";
  }
  if (r > 0) out += (out ? " " : "") + below100(r, final);
  return out;
}

export function numberToFrenchWords(value: number): string {
  let n = Math.floor(Math.abs(Math.round(value)));
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "zéro";
  if (n >= 1e12) return String(n);

  const groups: { n: number; name: string }[] = [
    { n: Math.floor(n / 1e9), name: "milliard" },
    { n: Math.floor((n % 1e9) / 1e6), name: "million" },
    { n: Math.floor((n % 1e6) / 1e3), name: "mille" },
    { n: n % 1e3, name: "" },
  ];
  const parts: string[] = [];
  groups.forEach((g, i) => {
    if (g.n === 0) return;
    const last = i === groups.length - 1;
    if (g.name === "mille") {
      parts.push(g.n === 1 ? "mille" : below1000(g.n, false) + " mille");
    } else if (g.name) {
      parts.push(below1000(g.n, false) + " " + g.name + (g.n > 1 ? "s" : ""));
    } else {
      parts.push(below1000(g.n, last));
    }
  });
  return parts.join(" ");
}
