/**
 * Fast, free, deterministic detectors (regex). They run before any LLM call.
 *
 * Two kinds of sensitive data are treated differently:
 *   - PII (email, phone…) → MASK it, then continue. The question still makes sense without the real value.
 *   - SECRETS (API keys, cards…) → REJECT. Someone pasted a credential; it must never reach an LLM or a log.
 */
export type FindingKind = "pii" | "secret";

interface Detector {
  label: string; // used in the mask, e.g. [EMAIL_1]
  kind: FindingKind;
  pattern: RegExp; // must have the g flag
  validate?: (match: string) => boolean; // cuts false positives
}

/** Luhn checksum: real card numbers pass it, random 16-digit numbers usually don't. */
export function luhnValid(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export const DETECTORS: Detector[] = [
  // secrets first, so a key isn't half-matched by a PII pattern
  { label: "AWS_KEY", kind: "secret", pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: "API_KEY", kind: "secret", pattern: /\b(sk|pk|rk)-[A-Za-z0-9_-]{20,}\b/g },
  { label: "GITHUB_TOKEN", kind: "secret", pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { label: "PRIVATE_KEY", kind: "secret", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { label: "CARD", kind: "secret", pattern: /\b(?:\d[ -]?){13,19}\b/g, validate: luhnValid },
  // PII
  { label: "EMAIL", kind: "pii", pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: "PAN", kind: "pii", pattern: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g }, // Indian PAN
  { label: "AADHAAR", kind: "pii", pattern: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g },
  { label: "PHONE", kind: "pii", pattern: /(?<![\w-]|\d\.)(?:\+\d{1,3}[ -]?)?(?:\d{5}[ -]?\d{5}|\(?\d{3}\)?[ -]?\d{3}[ -]?\d{4})(?![\w-]|\.\d)/g }, // 98765 43210 | (555) 123-4567
  { label: "IP", kind: "pii", pattern: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
];

export interface Finding {
  label: string;
  kind: FindingKind;
  placeholder: string; // e.g. [EMAIL_1]
}

export interface ScanResult {
  text: string; // text with every finding replaced by its placeholder
  findings: Finding[];
  hasSecret: boolean;
}

/**
 * Replace every match with a numbered placeholder like [EMAIL_1]. (The diagram's "Mask ******* {id3rs}".)
 * The same value always gets the same placeholder, so "mail a@b.com … reply to a@b.com" stays consistent.
 * We never keep the original values. Nothing downstream needs them.
 */
export function scanAndMask(input: string): ScanResult {
  let text = input;
  const findings: Finding[] = [];
  const counters = new Map<string, number>();

  for (const det of DETECTORS) {
    const seen = new Map<string, string>(); // original value → placeholder
    text = text.replace(det.pattern, (match) => {
      if (det.validate && !det.validate(match)) return match;
      let placeholder = seen.get(match);
      if (!placeholder) {
        const n = (counters.get(det.label) ?? 0) + 1;
        counters.set(det.label, n);
        placeholder = `[${det.label}_${n}]`;
        seen.set(match, placeholder);
        findings.push({ label: det.label, kind: det.kind, placeholder });
      }
      return placeholder;
    });
  }

  return { text, findings, hasSecret: findings.some((f) => f.kind === "secret") };
}
