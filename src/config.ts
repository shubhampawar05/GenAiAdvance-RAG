import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.startsWith("your-")) {
    throw new Error(`Env var ${name} is missing or still the placeholder — set it in .env`);
  }
  return value;
}

export const config = {
  openaiApiKey: required("OPENAI_API_KEY"),
  qdrantUrl: process.env.QDRANT_URL ?? "http://localhost:6333",
  collection: process.env.QDRANT_COLLECTION ?? "advance-rag",
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  models: {
    small: process.env.SMALL_MODEL ?? "gpt-5-nano", // query rewriting, judging
    answer: process.env.ANSWER_MODEL ?? "gpt-5-mini", // final answer
    embedding: process.env.EMBEDDING_MODEL ?? "text-embedding-3-small",
  },
} as const;
