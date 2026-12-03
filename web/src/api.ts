/** Typed client for the Advance RAG API. Mirrors the server's event/result shapes. */

export interface TranslatedQuery {
  original: string;
  rewritten: string;
  stepBack: string;
  subQuestions: string[];
  hydeDoc: string;
}
export interface Verdict {
  score: number;
  whatWentWrong: string;
  missingInfo: string;
  keywords: string[];
}
export interface Attempt {
  attempt: number;
  answer: string;
  verdict: Verdict;
  searchTextCount: number;
  scoreChange: number | null;
}
export interface Source {
  text: string;
  source: string;
  page?: number;
  pageEnd?: number;
  section?: string;
  chunkIndex: number;
}

export type AskEvent =
  | { type: "input_guard"; allowed: boolean; piiMasked: number; relevance: number | null }
  | { type: "translated"; translated: TranslatedQuery }
  | {
      type: "retrieved";
      attempt: number;
      searchTexts: number;
      candidates: number;
      unique: number;
      top: { source: string; page?: number; rrfScore: number; foundBy: number }[];
    }
  | { type: "answered"; attempt: number }
  | { type: "judged"; attempt: Attempt }
  | { type: "retrying"; attempt: number; newKeywords: string[] }
  | { type: "output_guard"; redacted: number }
  | { type: "cache_hit" };

export type AskResult =
  | { status: "rejected"; reason: string; message: string }
  | { status: "answered"; answer: string; sources: Source[]; passed: boolean; attempts: Attempt[]; cached?: boolean };

export interface Me {
  tenant: string;
  isPublic: boolean;
  canUpload: boolean;
}
export interface DocumentInfo {
  name: string;
  chunks: number;
}
export interface DocGuide {
  name: string;
  summary: string;
  topics: string[];
  questions: string[];
}

const KEY_STORAGE = "advance-rag:api-key";

/** The API key lives only in this browser (localStorage); visitors without one use the public demo. */
export function getStoredKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}
export function setStoredKey(key: string | null) {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* private mode: key lasts for this page only */
  }
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const key = getStoredKey();
  return key ? { ...extra, authorization: `Bearer ${key}` } : extra;
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error ?? `Request failed (${res.status})`, res.status);
  return body as T;
}

export const getMe = () => fetch("/me", { headers: headers() }).then((r) => json<Me>(r));
export const getDocuments = () =>
  fetch("/documents", { headers: headers() }).then((r) => json<{ documents: DocumentInfo[] }>(r));

export const getDocGuides = () =>
  fetch("/documents/guide", { headers: headers() }).then((r) => json<{ guides: DocGuide[] }>(r));

export async function ask(question: string): Promise<string> {
  const res = await fetch("/ask", {
    method: "POST",
    headers: headers({ "content-type": "application/json" }),
    body: JSON.stringify({ question }),
  });
  return (await json<{ jobId: string }>(res)).jobId;
}

export interface StreamHandlers {
  onEvent: (e: AskEvent) => void;
  onResult: (r: AskResult) => void;
  onError: (message: string) => void;
}

/** Read the job's Server-Sent Events with fetch (EventSource can't send the Authorization header). */
export async function streamJob(jobId: string, h: StreamHandlers, signal?: AbortSignal) {
  const res = await fetch(`/ask/${jobId}/stream`, { headers: headers(), signal });
  if (!res.ok || !res.body) return h.onError((await json<never>(res).catch((e: Error) => e)).message);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const event = raw.match(/^event: (.*)$/m)?.[1];
      const data = raw.match(/^data: (.*)$/m)?.[1];
      if (!event || !data) continue; // heartbeat
      const payload = JSON.parse(data);
      if (event === "progress") h.onEvent(payload.event as AskEvent);
      else if (event === "result") return h.onResult(payload as AskResult);
      else if (event === "error") return h.onError(payload.message ?? "The question failed.");
    }
  }
  h.onError("The connection closed before an answer arrived.");
}

export async function uploadDocument(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/index", { method: "POST", headers: headers(), body: form });
  return (await json<{ jobId: string }>(res)).jobId;
}

export interface IndexStatus {
  state: string;
  attemptsMade: number;
  result: { source: string; pages: number; chunks: number } | null;
  error: string | null;
}
export const getIndexStatus = (jobId: string) =>
  fetch(`/index/${jobId}`, { headers: headers() }).then((r) => json<IndexStatus>(r));
