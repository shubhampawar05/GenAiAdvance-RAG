/**
 * STEP 6b — OUTPUT GUARDRAILS: runs AFTER the answer is generated, before the user sees it.
 *
 * Your documents may contain personal data or secrets (a config snippet with a key, an employee's email).
 * The answer model might quote them, so we run the same detectors on the answer and redact what they find.
 * Output is redacted, never rejected: the rest of the answer is still useful.
 */
import { scanAndMask, type Finding } from "./detectors.js";

export interface OutputGuardResult {
  answer: string;
  redacted: Finding[];
}

export function outputGuard(answer: string): OutputGuardResult {
  const scan = scanAndMask(answer);
  return { answer: scan.text, redacted: scan.findings };
}
