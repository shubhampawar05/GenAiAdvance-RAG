import { useCallback, useEffect, useRef, useState } from "react";
import { Answer } from "./Answer";
import { DocGuideDialog, DocGuides } from "./DocGuide";
import { PipelineGraph } from "./PipelineGraph";
import { Trace, type TimedEvent } from "./Trace";
import { UploadDialog } from "./UploadDialog";
import {
  ApiError, ask, getDocGuides, getDocuments, getMe, getStoredKey, setStoredKey, streamJob,
  type AskResult, type DocGuide, type DocumentInfo, type Me,
} from "./api";

const REPO_URL = "https://github.com/shubhampawar05/GenAiAdvance-RAG";

const SAMPLE_QUESTIONS = [
  "What is a connectionless service?",
  "Why does TCP keep closed connections in TIME_WAIT?",
  "What is the temporal dead zone in JavaScript?",
];

interface Turn {
  id: number;
  question: string;
  askedAt: number; // Date.now() when asked, for the history list
  startedAt: number;
  events: TimedEvent[];
  status: "pending" | "answered" | "rejected" | "error";
  result?: AskResult;
  error?: string;
  durationMs?: number;
}

const HISTORY_KEY = "advance-rag:history";
const HISTORY_MAX = 30;

/** Past questions live only in this browser. Pending turns aren't saved: their stream can't be resumed. */
function loadHistory(): Turn[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? (JSON.parse(raw) as Turn[]) : [];
    return Array.isArray(list) ? list.filter((t) => t && t.status !== "pending") : [];
  } catch {
    return [];
  }
}
function saveHistory(turns: Turn[]) {
  try {
    const done = turns.filter((t) => t.status !== "pending").slice(-HISTORY_MAX);
    if (done.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(done));
    else localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* storage full or blocked: history lasts for this page only */
  }
}

function timeAgo(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function turnBadge(t: Turn): { tone: "pass" | "fail" | "muted" | "busy"; text: string } {
  if (t.status === "pending") return { tone: "busy", text: "Answering" };
  if (t.status === "error") return { tone: "fail", text: "Failed" };
  const r = t.result!;
  if (r.status === "rejected") return { tone: "muted", text: "Blocked" };
  const best = Math.max(...r.attempts.map((a) => a.verdict.score));
  return { tone: r.passed ? "pass" : "fail", text: `${best}/10` };
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [access, setAccess] = useState<"loading" | "ok" | "needs-key" | "offline">("loading");
  const [documents, setDocuments] = useState<DocumentInfo[] | null>(null);
  const [turns, setTurns] = useState<Turn[]>(loadHistory);
  const [selected, setSelected] = useState<number | null>(null);
  const [question, setQuestion] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [guides, setGuides] = useState<DocGuide[] | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [tab, setTab] = useState<"answers" | "steps">("answers");
  const nextId = useRef(Math.max(0, ...turns.map((t) => t.id)) + 1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadDocuments = useCallback(() => {
    getDocuments()
      .then((d) => {
        setDocuments(d.documents);
        if (d.documents.length === 0) return setGuides([]);
        setGuides(null); // the first request after indexing writes the guides, which takes a few seconds
        getDocGuides()
          .then((g) => setGuides(g.guides))
          .catch(() => setGuides([]));
      })
      .catch(() => setDocuments([]));
  }, []);

  const loadMe = useCallback(async () => {
    try {
      setMe(await getMe());
      setAccess("ok");
      loadDocuments();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (getStoredKey()) {
          setStoredKey(null); // stale or revoked key: fall back to the public demo
          return loadMe();
        }
        setMe(null);
        setAccess("needs-key");
      } else setAccess("offline");
    }
  }, [loadDocuments]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  useEffect(() => saveHistory(turns), [turns]);

  const patch = (id: number, fn: (t: Turn) => Turn) => setTurns((list) => list.map((t) => (t.id === id ? fn(t) : t)));
  const pending = turns.some((t) => t.status === "pending");

  async function submit(q: string) {
    const text = q.trim();
    if (!text || pending) return;
    const id = nextId.current++;
    const startedAt = performance.now();
    setTurns((list) => [...list, { id, question: text, askedAt: Date.now(), startedAt, events: [], status: "pending" }]);
    setSelected(id);
    setQuestion("");
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));

    const done = (p: Partial<Turn>) => patch(id, (t) => ({ ...t, ...p, durationMs: performance.now() - startedAt }));
    try {
      const jobId = await ask(text);
      await streamJob(jobId, {
        onEvent: (event) => patch(id, (t) => ({ ...t, events: [...t.events, { event, at: performance.now() - startedAt }] })),
        onResult: (result) => done({ status: result.status, result }),
        onError: (error) => done({ status: "error", error }),
      });
    } catch (err) {
      done({ status: "error", error: (err as Error).message });
    }
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
  }

  const current = turns.find((t) => t.id === selected) ?? turns[turns.length - 1];

  const pick = (id: number) => {
    setSelected(id);
    document.getElementById(`turn-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const clearHistory = () => {
    setTurns((list) => list.filter((t) => t.status === "pending"));
    setSelected(null);
  };
  const hasDocs = (documents?.length ?? 0) > 0;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" />
            <path d="M8 22 L14 12 L19 18 L24 9" />
          </svg>
          <div>
            <h1>Advance RAG</h1>
            <p>Answers from your documents, with every step shown</p>
          </div>
        </div>

        <section className="kb" aria-label="Documents searched">
          {documents === null ? (
            <span className="muted">Loading documents…</span>
          ) : hasDocs ? (
            <button
              type="button"
              className="doc-chips"
              onClick={() => setGuideOpen(true)}
              title="See what the documents cover"
              aria-label={`Documents: ${documents.map((d) => d.name).join(", ")}. See what they cover.`}
            >
              {documents.map((d) => (
                <span key={d.name} className="doc-chip">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13" />
                  </svg>
                  <span className="doc-name">{d.name}</span>
                  <span className="doc-count">{d.chunks.toLocaleString()}</span>
                </span>
              ))}
              <span className="doc-about">What's inside</span>
            </button>
          ) : (
            <span className="muted">No documents yet</span>
          )}
        </section>

        <div className="top-actions">
          <button type="button" className="secondary" onClick={() => setUploadOpen(true)}>
            Add documents
          </button>
          <ThemeButton />
          <a className="gh" href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
            </svg>
          </a>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="View">
        <button role="tab" aria-selected={tab === "answers"} onClick={() => setTab("answers")}>
          Answers
        </button>
        <button role="tab" aria-selected={tab === "steps"} onClick={() => setTab("steps")}>
          Steps
        </button>
      </div>

      <main className="panes">
        <nav className="history" aria-label="Question history">
          <div className="history-head">
            <h2>History</h2>
            {turns.length > 0 && (
              <button type="button" className="link" onClick={clearHistory} disabled={pending}>
                Clear
              </button>
            )}
          </div>
          {turns.length === 0 ? (
            <p className="muted history-empty">Questions you ask are kept here, in this browser only.</p>
          ) : (
            <ol>
              {[...turns].reverse().map((t) => {
                const b = turnBadge(t);
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      className="history-item"
                      aria-current={t.id === current?.id ? "true" : undefined}
                      onClick={() => pick(t.id)}
                    >
                      <span className="h-q">{t.question}</span>
                      <span className="h-meta">
                        <span className={`h-badge ${b.tone}`}>{b.text}</span>
                        <span>{timeAgo(t.askedAt)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </nav>

        <section className={`chat${tab === "answers" ? " show" : ""}`} aria-label="Answers">
          <div className="thread">
            {turns.length === 0 && (
              <Empty
                access={access}
                documents={documents ?? []}
                guides={guides}
                onPick={(q) => void submit(q)}
                onAdd={() => setUploadOpen(true)}
              />
            )}
            {turns.map((t) => (
              <article key={t.id} id={`turn-${t.id}`} className={`turn${t.id === current?.id ? " selected" : ""}`}>
                <h2 className="q">{t.question}</h2>
                <TurnBody turn={t} />
                <button
                  type="button"
                  className="steps-link"
                  onClick={() => {
                    setSelected(t.id);
                    setTab("steps");
                  }}
                  aria-pressed={t.id === current?.id}
                >
                  {t.id === current?.id ? "Steps shown" : "Show steps"}
                </button>
              </article>
            ))}
            <div ref={endRef} />
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(question);
            }}
          >
            <label htmlFor="question" className="visually-hidden">
              Your question
            </label>
            <textarea
              id="question"
              ref={inputRef}
              rows={1}
              placeholder={hasDocs ? "Ask about the documents" : "Add a document first"}
              value={question}
              maxLength={500}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit(question);
                }
              }}
              disabled={access !== "ok"}
            />
            <div className="composer-foot">
              <span className="hint">
                {question.length > 400 ? `${500 - question.length} characters left` : "Enter to ask, Shift+Enter for a new line"}
              </span>
              <button type="submit" className="primary send" disabled={!question.trim() || pending || access !== "ok"}>
                {pending ? "Answering…" : "Ask"}
              </button>
            </div>
          </form>
        </section>

        <aside className={`steps${tab === "steps" ? " show" : ""}`} aria-label="Steps for the selected answer">
          <header className="steps-head">
            <h2>How the answer was found</h2>
            {current && <p className="steps-q">{current.question}</p>}
          </header>
          <PipelineGraph events={current?.events ?? []} pending={current?.status === "pending"} />
          {current ? (
            <Trace events={current.events} pending={current.status === "pending"} />
          ) : (
            <dl className="stage-guide">
              <dt>Guard</dt>
              <dd>Masks personal details and checks the question is about the documents.</dd>
              <dt>Rewrite</dt>
              <dd>Turns one question into several searches: a rewrite, a broader question, sub-questions and a guessed answer.</dd>
              <dt>Search</dt>
              <dd>Runs every search and merges the results by how often each passage comes up.</dd>
              <dt>Answer</dt>
              <dd>Drafts an answer that cites the passages it used.</dd>
              <dt>Judge</dt>
              <dd>Grades the draft out of 10. Under 6, it searches again with new terms.</dd>
              <dt>Output</dt>
              <dd>Hides any sensitive values before the answer is shown.</dd>
            </dl>
          )}
        </aside>
      </main>

      <DocGuideDialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        documents={documents ?? []}
        guides={guides}
        onPick={(q) => void submit(q)}
        disabled={pending || access !== "ok"}
      />

      <UploadDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        me={me}
        onKeyChange={() => void loadMe()}
        onIndexed={loadDocuments}
      />
    </div>
  );
}

function TurnBody({ turn: t }: { turn: Turn }) {
  if (t.status === "pending") {
    return (
      <div className="working" role="status">
        <span className="working-dot" aria-hidden="true" />
        {liveStage(t.events)}
      </div>
    );
  }
  if (t.status === "error") return <p className="notice error">{t.error}</p>;
  const r = t.result!;
  if (r.status === "rejected") return <p className="notice">{r.message}</p>;
  const best = Math.max(...r.attempts.map((a) => a.verdict.score));
  const secs = t.durationMs ? `${(t.durationMs / 1000).toFixed(1)}s` : null;
  return (
    <>
      <Answer text={r.answer} sources={r.sources} />
      <ul className="meta" aria-label="About this answer">
        <li className={`score ${r.passed ? "pass" : "fail"}`} title="The judge's grade for this answer">
          {best}/10
        </li>
        {!r.passed && <li className="low">Low confidence, check the sources</li>}
        {r.attempts.length > 1 && <li>{r.attempts.length} attempts</li>}
        {secs && <li>{secs}</li>}
        {r.cached && <li>From cache</li>}
      </ul>
    </>
  );
}

const THEME_KEY = "advance-rag:theme";
type Theme = "light" | "dark";

/** The theme in effect now: the viewer's pick if they made one (set on <html> by index.html), else the system's. */
function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function ThemeButton() {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  useEffect(() => {
    // Follow system changes until the viewer picks a theme themselves.
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (!document.documentElement.dataset.theme) setTheme(mq.matches ? "dark" : "light");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const next: Theme = theme === "dark" ? "light" : "dark";
  const toggle = () => {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    setTheme(next);
  };
  const label = `Switch to ${next} mode`;
  return (
    <button type="button" className="theme-btn" onClick={toggle} aria-label={label} title={label}>
      {theme === "dark" ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
        </svg>
      )}
    </button>
  );
}

function liveStage(events: TimedEvent[]): string {
  const last = events[events.length - 1]?.event;
  switch (last?.type) {
    case undefined:
    case "cache_hit":
      return "Checking the question…";
    case "input_guard":
      return "Rewriting it into searches…";
    case "translated":
    case "retrying":
      return "Searching the documents…";
    case "retrieved":
      return "Drafting an answer…";
    case "answered":
      return "Grading the draft…";
    case "judged":
      return last.attempt.verdict.score >= 6 ? "Checking for sensitive data…" : "Searching again…";
    default:
      return "Finishing…";
  }
}

function Empty({
  access,
  documents,
  guides,
  onPick,
  onAdd,
}: {
  access: string;
  documents: DocumentInfo[];
  guides: DocGuide[] | null;
  onPick: (q: string) => void;
  onAdd: () => void;
}) {
  if (access === "loading") return <p className="muted empty">Connecting…</p>;
  if (access === "offline")
    return <p className="notice error">The API isn't reachable. If it was asleep, wait a minute and reload the page.</p>;
  if (access === "needs-key")
    return (
      <div className="empty">
        <h2>This site needs a key</h2>
        <p>Questions here are limited to people with an access key.</p>
        <button type="button" className="primary" onClick={onAdd}>
          Enter key
        </button>
      </div>
    );
  if (documents.length === 0)
    return (
      <div className="empty">
        <h2>Nothing to search yet</h2>
        <p>Add a PDF, Markdown or text file, and questions will be answered from it.</p>
        <button type="button" className="primary" onClick={onAdd}>
          Add documents
        </button>
      </div>
    );
  const noGuides = guides !== null && guides.length === 0;
  return (
    <div className="empty">
      <h2>Ask the documents</h2>
      <p>
        Answers come only from the {documents.length === 1 ? "file" : `${documents.length} files`} below, with citations.
        Pick a question to start, or ask your own about these topics.
      </p>
      {noGuides ? (
        <ul className="samples">
          {SAMPLE_QUESTIONS.map((q) => (
            <li key={q}>
              <button type="button" onClick={() => onPick(q)}>
                {q}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <DocGuides documents={documents} guides={guides} onPick={onPick} />
      )}
    </div>
  );
}
