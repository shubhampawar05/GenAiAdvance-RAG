import OpenAI from "openai";
import { config } from "../config.js";

export const openai = new OpenAI({ apiKey: config.openaiApiKey });

/** Turn a list of texts into vectors. OpenAI accepts many inputs per call, so we batch. */
export async function embed(texts: string[], batchSize = 100): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const res = await openai.embeddings.create({ model: config.models.embedding, input: batch });
    vectors.push(...res.data.map((d) => d.embedding));
  }
  return vectors;
}
