import { esc, multiline, printHtml } from "@/lib/printDocument";
import { numberToFrenchWords } from "@/lib/numberToWords";
import type { BusinessDocType, BusinessDocument, Company } from "@/types";

// Bordereau de livraison, facture proforma et facture définitive : mise en page A4 inspirée des modèles Word de l'entreprise.

export const DOC_LABELS: Record<BusinessDocType, string> = {
  BORDEREAU: "Bordereau de livraison",
  PROFORMA: "Facture proforma",
  DEFINITIVE: "Facture définitive",
};
const TITLES: Record<BusinessDocType, string> = {
  BORDEREAU: "BORDEREAU DE LIVRAISON",
  PROFORMA: "FACTURE PROFORMA",
  DEFINITIVE: "FACTURE DEFINITIVE",
};
const WORD_FOR_TITLE: Record<BusinessDocType, string> = { BORDEREAU: "", PROFORMA: "PROFORMA", DEFINITIVE: "DEFINITIVE" };

export const nf = (n: number) => (Math.round(n * 100) / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 }).replace(/[  ]/g, " ");

const two = (n: number) => String(n).padStart(2, "0");
export function formatDocDate(iso: string): string {
  const d = new Date(iso);
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

export function buildBusinessDocumentHtml(doc: BusinessDocument, company: Company): string {
  const priced = doc.type !== "BORDEREAU";
  const contact: string[] = [];
  if (company.address) contact.push(`<div><b>SIEGE :</b> ${esc(company.address)}</div>`);
  if (company.phone) contact.push(`<div class="small"><b>Contacts :</b> ${esc(company.phone)}</div>`);
  if (company.email) contact.push(`<div class="small email">E-mail : ${esc(company.email)}</div>`);

  const rows = doc.lines
    .map((l, i) => {
      const qty = `${nf(l.quantity)}${l.unit ? ` ${esc(l.unit)}` : ""}`;
      return priced
        ? `<tr><td class="c">${two(i + 1)}</td><td>${esc(l.designation)}</td><td class="c">${qty}</td><td class="c">${nf(l.unitPrice)}</td><td class="r">${nf(l.total)}</td></tr>`
        : `<tr><td class="c">${two(i + 1)}</td><td>${esc(l.designation)}</td><td class="c">${qty}</td><td>${esc(l.observation)}</td></tr>`;
    })
    .join("");

  const head = priced
    ? `<tr><th style="width:9%">N°</th><th>DÉSIGNATION</th><th style="width:15%">QUANTITÉ</th><th style="width:17%">PRIX UNITAIRE</th><th style="width:18%">PRIX TOTAL</th></tr>`
    : `<tr><th style="width:9%">N°</th><th>DÉSIGNATION</th><th style="width:18%">QUANTITÉ</th><th style="width:28%">Observations</th></tr>`;

  const totalRow = priced
    ? `<tr class="total"><td colspan="4" class="c">TOTAL TTC</td><td class="r">${nf(doc.totalAmount)} F</td></tr>`
    : "";
  const words = priced
    ? `<p class="arrete">Arrêté la présente Facture ${WORD_FOR_TITLE[doc.type]} à la somme de : <b>${esc(numberToFrenchWords(doc.totalAmount).toUpperCase())} (${nf(doc.totalAmount)}) FRANCS CFA.</b></p>`
    : "";
  const signatures = priced
    ? `<div class="sign"><span></span><b>LE RESPONSABLE</b></div>`
    : `<div class="sign"><b>Le Fournisseur</b><b>Le Réceptionnaire</b></div>`;

  const city = company.city ? `${esc(company.city)}, le ` : "Le ";

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>${esc(TITLES[doc.type])} N°${esc(doc.number)}</title>
<style>
  @page { size: A4; margin: 10mm 14mm 24mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Times New Roman", Times, serif; font-size: 13px; color: #111; margin: 0; }
  .head { display: flex; align-items: center; gap: 12px; }
  .logo { width: 34mm; flex: none; text-align: center; }
  .logo img { max-width: 100%; max-height: 26mm; object-fit: contain; }
  .head-text { flex: 1; text-align: center; line-height: 1.35; }
  .title-top { font-family: Arial, Helvetica, sans-serif; font-size: 22px; font-weight: 800; color: #14275e; line-height: 1.1; margin-bottom: 6px; }
  .act { font-weight: 700; font-size: 11.5px; margin-bottom: 3px; }
  .small { font-size: 11px; font-weight: 700; }
  .email { font-weight: 400; color: #1a4fb4; text-decoration: underline; }
  .rule { border: 0; border-top: 3px solid #7a1f2b; margin: 8px 0 14px; }
  .date { text-align: right; margin-bottom: 10px; }
  h1 { font-family: Arial, Helvetica, sans-serif; font-size: 18px; text-align: center; margin: 4px 0 14px; }
  .line { font-weight: 700; margin: 8px 0 12px; font-size: 14px; }
  .line u { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; font-family: Arial, Helvetica, sans-serif; }
  th, td { border: 1px solid #111; padding: 4px 7px; font-size: 13px; }
  th { font-size: 11.5px; font-family: "Times New Roman", serif; }
  tr { page-break-inside: avoid; }
  td.c, th { text-align: center; }
  td.r { text-align: right; }
  tr.total td { font-weight: 800; font-size: 14px; }
  .arrete { margin: 8px 0 0 18px; font-family: Arial, Helvetica, sans-serif; font-size: 13px; }
  .sign { display: flex; justify-content: space-between; margin: 34px 40px 0 40px; page-break-inside: avoid; }
  .foot { position: fixed; left: 0; right: 0; bottom: 0; border-top: 3px solid #111; padding-top: 4px; text-align: center; font-size: 10px; font-weight: 700; line-height: 1.35; }
  .foot .slogan { color: #1a4fb4; font-style: italic; text-decoration: underline; }
</style></head><body>
  <div class="head">
    <div class="logo">${company.logo ? `<img src="${esc(company.logo)}" alt="">` : ""}</div>
    <div class="head-text">
      <div class="title-top">${esc(company.docTitle || company.name)}</div>
      ${company.activities ? `<div class="act">${multiline(company.activities)}</div>` : ""}
      ${contact.join("")}
    </div>
  </div>
  <hr class="rule">
  <div class="date">${city}${formatDocDate(doc.docDate)}</div>
  <h1>${esc(TITLES[doc.type])} N°${esc(doc.number)}</h1>
  <div class="line"><u>DOIT</u> : ${esc(doc.clientName)}</div>
  ${doc.subject ? `<div class="line"><u>Objet</u> : ${esc(doc.subject)}</div>` : ""}
  <table><thead>${head}</thead><tbody>${rows}${totalRow}</tbody></table>
  ${words}
  ${signatures}
  <div class="foot">${company.docFooter ? multiline(company.docFooter) : ""}${company.slogan ? `<div class="slogan">${esc(company.slogan)}</div>` : ""}</div>
</body></html>`;
}

export function printBusinessDocument(doc: BusinessDocument, company: Company) {
  printHtml(buildBusinessDocumentHtml(doc, company));
}
