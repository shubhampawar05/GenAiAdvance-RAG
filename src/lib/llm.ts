import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { openai } from "./openai.js";
import { config } from "../config.js";

/**
 * How long a GPT-5 model "thinks" before replying. Left unset, it defaults to medium, which adds seconds of hidden
 * reasoning to every call. Rewriting a question or a yes/no safety check needs almost none, so the small model
 * defaults to minimal; the judge asks for low (see judge.ts). Other models reject the field, so they get nothing.
 */
export type Effort = "minimal" | "low" | "medium" | "high";
function reasoningOptions(model: string, effort: Effort) {
  return model.startsWith("gpt-5") ? { reasoning: { effort } } : {};
}

/** Plain text answer from a model. */
export async function askText(
  system: string,
  user: string,
  model: string = config.models.small,
  effort: Effort = "minimal",
) {
  const res = await openai.responses.create({ model, instructions: system, input: user, ...reasoningOptions(model, effort) });
  return res.output_text.trim();
}

/**
 * Structured answer: the model must return JSON matching `schema`, and we get a typed object back.
 * This is how we get e.g. a clean string[] of sub-questions without parsing free text.
 */
export async function askStructured<T extends z.ZodType>(
  system: string,
  user: string,
  schema: T,
  name: string,
  model: string = config.models.small,
  effort: Effort = "minimal",
): Promise<z.infer<T>> {
  const res = await openai.responses.parse({
    model,
    instructions: system,
    input: user,
    text: { format: zodTextFormat(schema, name) },
    ...reasoningOptions(model, effort),
  });
  if (!res.output_parsed) throw new Error(`Model returned no parsable ${name}`);
  return res.output_parsed as z.infer<T>;
}
