/**
 * Try Step 2 on its own:
 *   npm run translate -- "why does let throw error before declaring but var dont"
 */
import { translateQuery, toSearchTexts } from "./translate.js";

const question = process.argv.slice(2).join(" ") || "why does let throw error before declaring but var dont";

const start = Date.now();
const t = await translateQuery(question);

console.log(`\n🔎 Original:     ${t.original}`);
console.log(`\n✏️  Rewritten:    ${t.rewritten}`);
console.log(`\n⬆️  Step-back:    ${t.stepBack}`);
console.log(`\n🔀 Sub-questions:`);
t.subQuestions.forEach((q, i) => console.log(`   ${i + 1}. ${q}`));
console.log(`\n📄 HyDE document:\n${t.hydeDoc.replace(/^/gm, "   ")}`);
console.log(`\n→ ${toSearchTexts(t).length} search texts ready for retrieval (${Date.now() - start} ms, 4 calls in parallel)\n`);
