/**
 * Full query side with the judge loop:
 *   npm run crag -- "why does let throw error before declaring but var dont"
 *   npm run crag -- "how do I configure kubernetes ingress"   (not in docs → watch it retry)
 */
import { config } from "../config.js";
import { correctiveRag, type CragEvent } from "./crag.js";

const question = process.argv.slice(2).join(" ") || "why does let throw error before declaring but var dont";
console.log(`\n❓ ${question}\n`);

function log(e: CragEvent) {
  switch (e.type) {
    case "translated":
      return console.log(`🔀 Translated into ${e.translated.subQuestions.length} sub-questions + rewrite + step-back + HyDE`);
    case "retrieved":
      return console.log(`\n── Attempt ${e.attempt} ──\n📥 Searched with ${e.searchTexts} texts → ${e.unique} unique chunks → top 5`);
    case "answered":
      return console.log("💬 Answer generated");
    case "judged": {
      const { verdict: v, scoreChange } = e.attempt;
      const change = scoreChange === null ? "" : ` (${scoreChange >= 0 ? "+" : ""}${scoreChange})`;
      console.log(`⚖️  Score ${v.score}/10${change}`);
      if (v.score < 9) console.log(`   what went wrong: ${v.whatWentWrong}`);
      if (v.missingInfo) console.log(`   missing: ${v.missingInfo}`);
      return;
    }
    case "retrying":
      return console.log(`🔁 Retrying with new keywords: ${e.newKeywords.join(" · ") || "(none new)"}`);
  }
}

const r = await correctiveRag(question, config.defaultTenant, undefined, log);

console.log(`\n${r.passed ? "✅" : "⚠️  Best effort (no attempt passed)"} — using attempt ${r.best.attempt} (score ${r.best.verdict.score}/10)\n`);
console.log(r.answer + "\n");
console.log("📚 Sources:");
r.sources.forEach((s, i) => console.log(`  [${i + 1}] ${s.page ? `${s.source} p.${s.page}` : s.source}`));
console.log(`\nScore history: ${r.attempts.map((a) => a.verdict.score).join(" → ")}\n`);
