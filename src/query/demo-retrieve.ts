/**
 * Try Steps 2 + 3 together:
 *   npm run retrieve -- "why does let throw error before declaring but var dont"
 *   npm run retrieve -- --no-translate "..."     (plain single-query search, to compare)
 */
import { config } from "../config.js";
import { translateQuery, toSearchTexts, type SearchText } from "./translate.js";
import { retrieve } from "./retrieve.js";

const args = process.argv.slice(2);
const noTranslate = args.includes("--no-translate");
const question = args.filter((a) => a !== "--no-translate").join(" ") ||
  "why does let throw error before declaring but var dont";

const searchTexts: SearchText[] = noTranslate
  ? [{ kind: "original", text: question }]
  : toSearchTexts(await translateQuery(question));

console.log(`\nSearching with ${searchTexts.length} text(s):`);
searchTexts.forEach((s) => console.log(`  [${s.kind}] ${s.text.slice(0, 90).replace(/\s+/g, " ")}${s.text.length > 90 ? "…" : ""}`));

const result = await retrieve(searchTexts, config.defaultTenant);
console.log(`\n${result.candidates} candidates → ${result.unique} unique chunks → top ${result.top.length}:\n`);

result.top.forEach((r, i) => {
  const where = r.item.page ? `${r.item.source} p.${r.item.page}` : r.item.source;
  console.log(`#${i + 1}  rrf=${r.rrfScore.toFixed(4)}  found by ${r.foundBy.length}/${searchTexts.length} queries  (${where})`);
  console.log(`    ${r.item.text.slice(0, 160).replace(/\s+/g, " ")}…\n`);
});
