/**
 * STEP 2 — QUERY TRANSLATION
 *
 * The user's raw question is often a poor search query: vague, too specific, or several questions in one.
 * We turn ONE question into SEVERAL search texts, each finding different relevant chunks:
 *
 *                       ┌─ rewrite      → same question, clearer wording        (fixes typos / vagueness)
 *   user question ──────┼─ step-back    → broader concept behind it             (MORE abstraction)
 *                       ├─ sub-questions→ 2–4 smaller, specific questions       (LESS abstraction)
 *                       └─ HyDE         → a made-up answer, embedded instead    (answers look like answers)
 *
 * All four run in parallel on the small model. Step 3 searches Qdrant with every one of them and fuses the results.
 */
import { z } from "zod";
import { askText, askStructured } from "../lib/llm.js";

// 1. REWRITE — fix grammar/typos, expand abbreviations, keep the meaning.
export function rewriteQuery(question: string) {
  return askText(
    `You rewrite user questions into clear, specific search queries for a technical knowledge base.
Fix typos and grammar, expand abbreviations, keep all key terms. Do not answer the question.
Return only the rewritten question.`,
    question,
  );
}

// 2. STEP-BACK PROMPTING (more abstraction) — ask about the general principle first.
//    "Why does `let x` throw before its line?" → "How does variable hoisting work for let/const/var?"
export function stepBackQuery(question: string) {
  return askText(
    `You are an expert at stepping back from a specific question to the more general concept or principle behind it.
Given a question, write ONE broader "step-back" question whose answer gives the background needed to answer the original.
Return only the step-back question.

Example:
Question: Why does accessing a let variable before its declaration throw an error?
Step-back: How does hoisting work for var, let and const in JavaScript?`,
    question,
  );
}

// 3. SUB-QUESTIONS / DECOMPOSITION (less abstraction) — split a compound question into simple ones.
const SubQuestions = z.object({
  subQuestions: z.array(z.string()).describe("2 to 4 self-contained sub-questions"),
});

export async function decomposeQuery(question: string) {
  const { subQuestions } = await askStructured(
    `Break the user's question into 2 to 4 simpler, self-contained sub-questions.
Each sub-question must make sense on its own (no "it"/"that" referring to the original) and target one fact or concept.
If the question is already atomic, return small variations that approach it from different angles.`,
    question,
    SubQuestions,
    "sub_questions",
  );
  return subQuestions.slice(0, 4);
}

// 4. HyDE (Hypothetical Document Embeddings) — let the LLM write an answer, then search with THAT.
//    A question and its answer chunk don't look alike; a fake answer and the real answer chunk do.
//    The fake answer may contain mistakes — that's fine, we only use it to find real chunks, never show it.
export function hydeDocument(question: string) {
  return askText(
    `Write a short, factual passage (about 100-150 words) that directly answers the question,
in the style of technical documentation. Do not mention that this is hypothetical.`,
    question,
  );
}

export interface TranslatedQuery {
  original: string;
  rewritten: string;
  stepBack: string;
  subQuestions: string[];
  hydeDoc: string;
}

/** Run all four translations in parallel. */
export async function translateQuery(question: string): Promise<TranslatedQuery> {
  const [rewritten, stepBack, subQuestions, hydeDoc] = await Promise.all([
    rewriteQuery(question),
    stepBackQuery(question),
    decomposeQuery(question),
    hydeDocument(question),
  ]);
  return { original: question, rewritten, stepBack, subQuestions, hydeDoc };
}

export interface SearchText {
  kind: "original" | "rewritten" | "step-back" | "sub-question" | "hyde" | "keyword"; // keyword: added by Step 5
  text: string;
}

/** Flatten into the list of texts we will embed and search with (used in Step 3). */
export function toSearchTexts(t: TranslatedQuery): SearchText[] {
  return [
    { kind: "original", text: t.original },
    { kind: "rewritten", text: t.rewritten },
    { kind: "step-back", text: t.stepBack },
    ...t.subQuestions.map((text) => ({ kind: "sub-question" as const, text })),
    { kind: "hyde", text: t.hydeDoc },
  ];
}
