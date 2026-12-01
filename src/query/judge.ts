/** Step 5: the "mini model" judge from the diagram. Scores an answer and suggests keywords for a retry. */
import { z } from "zod";
import { askStructured } from "../lib/llm.js";
import type { ChunkPayload } from "../lib/qdrant.js";
import { JUDGE_SYSTEM_PROMPT, buildJudgeMessage } from "./prompts.js";
import { clampScore, type Verdict } from "./crag-logic.js";

const VerdictSchema = z.object({
  score: z.number().int().describe("1 to 10"),
  whatWentWrong: z.string(),
  missingInfo: z.string(),
  keywords: z.array(z.string()).describe("3 to 6 search phrases"),
});

export async function judgeAnswer(question: string, chunks: ChunkPayload[], answer: string): Promise<Verdict> {
  const v = await askStructured(JUDGE_SYSTEM_PROMPT, buildJudgeMessage(question, chunks, answer), VerdictSchema, "verdict");
  return { ...v, score: clampScore(v.score), keywords: v.keywords.slice(0, 6) };
}
