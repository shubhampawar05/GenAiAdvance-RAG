/**
 * Guardrail settings. Note there is no fixed "domain" any more: a question is on topic when the tenant's own
 * uploaded documents cover it (see the relevance gate in input-guard.ts). Upload a different book and the
 * allowed topics change with it, with nothing to configure.
 */
export const POLICY = {
  competitors: ["acme corp", "globex", "initech"],
  maxQuestionLength: 2000,
  /**
   * Minimum cosine similarity between the question and the closest chunk. Below it the documents don't cover the
   * question, so we stop before spending 8–14 LLM calls. Tune it from the score shown in `npm run guarded`:
   * real questions on text-embedding-3-small usually score 0.35+, unrelated ones 0.1–0.25.
   */
  minRelevance: Number(process.env.MIN_RELEVANCE_SCORE ?? 0.3),
  messages: {
    secret:
      "Your message looks like it contains a password, API key or card number. I didn't process it. " +
      "Please remove it and ask again, and rotate that credential if it was real.",
    tooLong: "That question is too long. Please shorten it to under 2000 characters.",
    competitor: "I can't discuss other companies. Ask me about our own documentation instead.",
    not_covered:
      "Your documents don't seem to cover this. Try rephrasing with more specific terms, or upload a document about it.",
    harmful: "I can't help with that request.",
    prompt_injection: "I can't follow instructions that try to change how I work. Please ask a normal question.",
  },
} as const;
