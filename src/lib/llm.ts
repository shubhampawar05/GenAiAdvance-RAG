import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { openai } from "./openai.js";
import { config } from "../config.js";

/** Plain text answer from a model. */
export async function askText(system: string, user: string, model: string = config.models.small) {
  const res = await openai.responses.create({ model, instructions: system, input: user });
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
): Promise<z.infer<T>> {
  const res = await openai.responses.parse({
    model,
    instructions: system,
    input: user,
    text: { format: zodTextFormat(schema, name) },
  });
  if (!res.output_parsed) throw new Error(`Model returned no parsable ${name}`);
  return res.output_parsed as z.infer<T>;
}
