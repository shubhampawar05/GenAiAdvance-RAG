/**
 * A tiny streaming client to try the API:
 *   npm run client -- "why does let throw error before declaring but var dont"
 */
import "dotenv/config";

const API_KEY = process.env.API_KEY;
if (!API_KEY) {
  console.error("Set API_KEY (one of the keys in API_KEYS) in .env or the environment");
  process.exit(1);
}
const AUTH = { authorization: `Bearer ${API_KEY}` };
const BASE = process.env.API_URL ?? "http://localhost:3000";
const question = process.argv.slice(2).join(" ") || "why does let throw error before declaring but var dont";

const res = await fetch(`${BASE}/ask`, {
  method: "POST",
  headers: { "content-type": "application/json", ...AUTH },
  body: JSON.stringify({ question }),
});
const body = (await res.json()) as { jobId?: string; error?: string };
if (!res.ok || !body.jobId) {
  console.error(`❌ request rejected (${res.status}): ${body.error}`);
  process.exit(1);
}
const { jobId } = body;
console.log(`❓ ${question}\n📨 queued as job ${jobId}, streaming…\n`);

const stream = await fetch(`${BASE}/ask/${jobId}/stream`, { headers: AUTH });
const decoder = new TextDecoder();
let buffer = "";

for await (const chunk of stream.body!) {
  buffer += decoder.decode(chunk, { stream: true });
  let sep: number;
  while ((sep = buffer.indexOf("\n\n")) !== -1) {
    const raw = buffer.slice(0, sep);
    buffer = buffer.slice(sep + 2);
    const event = raw.match(/^event: (.*)$/m)?.[1];
    const data = raw.match(/^data: (.*)$/m)?.[1];
    if (!event || !data) continue; // heartbeat comment
    const payload = JSON.parse(data);

    if (event === "state") console.log(`   state: ${payload.state}`);
    else if (event === "retrying") console.log(`   ⚠️ worker crashed, BullMQ retrying: ${payload.message}`);
    else if (event === "progress") {
      const e = payload.event;
      const line =
        e.type === "input_guard" ? `🛡️  input guard: ${e.allowed ? "allowed" : "rejected"} (relevance ${e.relevance?.toFixed(3) ?? "n/a"})` :
        e.type === "translated" ? `🔀 translated (${e.translated.subQuestions.length} sub-questions)` :
        e.type === "retrieved" ? `📥 attempt ${e.attempt}: ${e.searchTexts} search texts → ${e.unique} chunks` :
        e.type === "answered" ? `💬 attempt ${e.attempt}: answer drafted` :
        e.type === "judged" ? `⚖️  attempt ${e.attempt.attempt}: score ${e.attempt.verdict.score}/10` :
        e.type === "retrying" ? `🔁 retrying with: ${e.newKeywords.join(" · ")}` :
        e.type === "output_guard" ? `🛡️  output guard: ${e.redacted} redacted` : JSON.stringify(e);
      console.log(line);
    } else if (event === "result") {
      if (payload.status === "rejected") console.log(`\n🚫 ${payload.message}`);
      else {
        console.log(`\n${payload.passed ? "✅" : "⚠️  low confidence"}\n\n${payload.answer}\n`);
        payload.sources.forEach((s: { source: string; page?: number }, i: number) =>
          console.log(`  [${i + 1}] ${s.page ? `${s.source} p.${s.page}` : s.source}`));
      }
    } else if (event === "error") console.log(`\n❌ failed: ${payload.message}`);
  }
}
