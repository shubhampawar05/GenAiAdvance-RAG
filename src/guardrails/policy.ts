/**
 * Your company's rules live here, in one file, as configuration rather than code.
 * Change these to fit your documents and organization.
 */
export const POLICY = {
  /** What this assistant is for. The LLM policy check uses it to spot off-topic questions. */
  domain:
    "JavaScript, Node.js and software engineering questions about the company's internal technical documents",

  /** Mentions of these are rejected before any LLM call (cheap, exact). Lowercase. */
  competitors: ["acme corp", "globex", "initech"],

  maxQuestionLength: 2000,

  messages: {
    secret:
      "Your message looks like it contains a password, API key or card number. I didn't process it. " +
      "Please remove it and ask again, and rotate that credential if it was real.",
    tooLong: "That question is too long. Please shorten it to under 2000 characters.",
    competitor: "I can't discuss other companies. Ask me about our own documentation instead.",
    off_topic: "I can only help with questions about our technical documentation.",
    harmful: "I can't help with that request.",
    prompt_injection: "I can't follow instructions that try to change how I work. Please ask a normal question.",
  },
} as const;
