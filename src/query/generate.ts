/**
 * STEP 4 — GENERATION
 *
 *   top 5 chunks + user question + system prompt ──► answer model ──► answer with [1] [2] citations
 *
 * The system prompt is where we make the answer reliable:
 *   - answer ONLY from the given context (grounding, so the model doesn't invent things)
 *   - cite each claim with [n] matching the numbered chunks
 *   - say so when the context doesn't contain the answer, instead of guessing
 * The chunks go in the user message, each with its number and source.
 */
import { config } from "../config.js";
import { openai } from "../lib/openai.js";
import type { ChunkPayload } from "../lib/qdrant.js";
import { ANSWER_SYSTEM_PROMPT, buildUserMessage } from "./prompts.js";

/** Non-streaming: returns the whole answer (Step 5's judge needs the full text). */
export async function generateAnswer(question: string, chunks: ChunkPayload[]): Promise<string> {
  const res = await openai.responses.create({
    model: config.models.answer,
    instructions: ANSWER_SYSTEM_PROMPT,
    input: buildUserMessage(question, chunks),
  });
  return res.output_text.trim();
}

/** Streaming: yields tokens as they arrive, for when the user is waiting on the answer (Step 7). */
export async function* streamAnswer(question: string, chunks: ChunkPayload[]): AsyncGenerator<string> {
  const stream = await openai.responses.create({
    model: config.models.answer,
    instructions: ANSWER_SYSTEM_PROMPT,
    input: buildUserMessage(question, chunks),
    stream: true,
  });
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") yield event.delta;
  }
}
