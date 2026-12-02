/**
 * Steps 2 → 3 → 4 end to end:
 *   npm run ask -- "why does let throw error before declaring but var dont"
 */
import { config } from "../config.js";
import { runPipeline } from "./pipeline.js";

const question = process.argv.slice(2).join(" ") || "why does let throw error before declaring but var dont";
console.log(`\n❓ ${question}\n`);

const r = await runPipeline(question, config.defaultTenant);

console.log(`💬 Answer:\n\n${r.answer}\n`);
console.log("📚 Sources:");
r.sources.forEach((s, i) => console.log(`  [${i + 1}] ${s.page ? `${s.source} p.${s.page}` : s.source}`));
console.log(
  `\n⏱  translate ${r.timings.translateMs} ms · retrieve ${r.timings.retrieveMs} ms ` +
    `(${r.retrieval.candidates} candidates → ${r.retrieval.unique} unique → top ${r.sources.length}) · ` +
    `generate ${r.timings.generateMs} ms\n`,
);
