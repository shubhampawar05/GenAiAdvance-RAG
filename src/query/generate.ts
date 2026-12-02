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

/**
 * GPT-5 models accept `verbosity` (how long the answer is) and `reasoning.effort` (how long they think first).
 * Low on both gives shorter answers and much faster responses; answering from 5 given chunks needs little thinking.
 * Other models (e.g. gpt-4o-mini) reject these fields, so they only get the prompt's length rule.
 * We deliberately don't cap max_output_tokens: for reasoning models it includes thinking tokens and can cut
 * the answer off mid-sentence or leave it empty.
 */
function lengthOptions(model: string) {
  return model.startsWith("gpt-5")
    ? { text: { verbosity: "low" as const }, reasoning: { effort: "low" as const } }
    : {};
}

/** Non-streaming: returns the whole answer (Step 5's judge needs the full text). */
export async function generateAnswer(question: string, chunks: ChunkPayload[]): Promise<string> {
  const res = await openai.responses.create({
    model: config.models.answer,
    instructions: ANSWER_SYSTEM_PROMPT,
    input: buildUserMessage(question, chunks),
    ...lengthOptions(config.models.answer),
  });
  return res.output_text.trim();
}

/** Streaming: yields tokens as they arrive, for when the user is waiting on the answer (Step 7). */
export async function* streamAnswer(question: string, chunks: ChunkPayload[]): AsyncGenerator<string> {
  const stream = await openai.responses.create({
    model: config.models.answer,
    instructions: ANSWER_SYSTEM_PROMPT,
    input: buildUserMessage(question, chunks),
    ...lengthOptions(config.models.answer),
    stream: true,
  });
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") yield event.delta;
  }
}
