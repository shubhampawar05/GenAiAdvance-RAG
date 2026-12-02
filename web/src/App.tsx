import { useCallback, useEffect, useRef, useState } from "react";
import { Answer } from "./Answer";
import { Trace, type TimedEvent } from "./Trace";
import { UploadDialog } from "./UploadDialog";
import {
  ApiError, ask, getDocuments, getMe, getStoredKey, setStoredKey, streamJob,
  type AskResult, type DocumentInfo, type Me,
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
  startedAt: number;
  events: TimedEvent[];
  status: "pending" | "answered" | "rejected" | "error";
  result?: AskResult;
  error?: string;
  durationMs?: number;
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [access, setAccess] = useState<"loading" | "ok" | "needs-key" | "offline">("loading");
  const [documents, setDocuments] = useState<DocumentInfo[] | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [question, setQuestion] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [tab, setTab] = useState<"answers" | "steps">("answers");
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadDocuments = useCallback(() => {
    getDocuments()
      .then((d) => setDocuments(d.documents))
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

  const patch = (id: number, fn: (t: Turn) => Turn) => setTurns((list) => list.map((t) => (t.id === id ? fn(t) : t)));
  const pending = turns.some((t) => t.status === "pending");

  async function submit(q: string) {
    const text = q.trim();
    if (!text || pending) return;
    const id = nextId.current++;
    const startedAt = performance.now();
    setTurns((list) => [...list, { id, question: text, startedAt, events: [], status: "pending" }]);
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
  const hasDocs = (documents?.length ?? 0) > 0;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>Advance RAG</h1>
          <p>Answers from your documents, with every retrieval step shown.</p>
        </div>
        <nav className="top-links">
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            Source on GitHub
          </a>
        </nav>
      </header>

      <section className="kb" aria-label="Knowledge base">
        <p>
          {documents === null ? (
            <span className="muted">Loading documents…</span>
          ) : hasDocs ? (
            <>
              <span className="muted">Answers come from </span>
              {documents.map((d, i) => (
                <span key={d.name}>
                  <span className="doc">{d.name}</span>
                  <span className="muted"> ({d.chunks.toLocaleString()} passages)</span>
                  {i < documents.length - 1 ? <span className="muted">, </span> : null}
                </span>
              ))}
            </>
          ) : (
            <span className="muted">No documents yet.</span>
          )}
        </p>
        <button type="button" className="secondary" onClick={() => setUploadOpen(true)}>
          Add documents
        </button>
      </section>

      <div className="tabs" role="tablist" aria-label="View">
        <button role="tab" aria-selected={tab === "answers"} onClick={() => setTab("answers")}>
          Answers
        </button>
        <button role="tab" aria-selected={tab === "steps"} onClick={() => setTab("steps")}>
          Steps
        </button>
      </div>

      <main className="panes">
        <section className={`chat${tab === "answers" ? " show" : ""}`} aria-label="Answers">
          <div className="thread">
            {turns.length === 0 && (
              <Empty
                access={access}
                hasDocs={hasDocs}
                onPick={(q) => void submit(q)}
                onAdd={() => setUploadOpen(true)}
              />
            )}
            {turns.map((t) => (
              <article key={t.id} className={`turn${t.id === current?.id ? " selected" : ""}`}>
                <h2 className="q">{t.question}</h2>
                <TurnBody turn={t} />
                <button
                  type="button"
                  className="link steps-link"
                  onClick={() => {
                    setSelected(t.id);
                    setTab("steps");
                  }}
                  aria-pressed={t.id === current?.id}
                >
                  {t.id === current?.id ? "Showing steps" : "Show steps"}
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
              rows={2}
              placeholder={hasDocs ? "Ask about the documents" : "Add a document first"}
              value={question}
              maxLength={2000}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit(question);
                }
              }}
              disabled={access !== "ok"}
            />
            <button type="submit" className="primary" disabled={!question.trim() || pending || access !== "ok"}>
              {pending ? "Answering…" : "Ask"}
            </button>
          </form>
        </section>

        <aside className={`steps${tab === "steps" ? " show" : ""}`} aria-label="Steps for the selected answer">
          <h2 className="steps-title">{current ? <>Steps for “{current.question}”</> : "Steps"}</h2>
          <Trace events={current?.events ?? []} pending={current?.status === "pending"} />
          {!current && (
            <p className="steps-intro">
              A question goes through six stages: a safety and relevance check, rewriting into several searches,
              search with rank fusion, a drafted answer, a self-grade with retries when it scores under 6, and a final
              check for sensitive data.
            </p>
          )}
        </aside>
      </main>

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
    return <p className="working">Working through the steps…</p>;
  }
  if (t.status === "error") return <p className="notice error">{t.error}</p>;
  const r = t.result!;
  if (r.status === "rejected") return <p className="notice">{r.message}</p>;
  const best = Math.max(...r.attempts.map((a) => a.verdict.score));
  const secs = t.durationMs ? `${(t.durationMs / 1000).toFixed(1)} s` : "";
  return (
    <>
      <Answer text={r.answer} sources={r.sources} />
      <p className={`meta${r.passed ? "" : " low"}`}>
        {r.passed
          ? `Graded ${best}/10${r.attempts.length > 1 ? ` after ${r.attempts.length} attempts` : ""}, ${secs}.`
          : `Low confidence: best of ${r.attempts.length} attempts graded ${best}/10. Check the sources.`}
        {r.cached ? " Replayed from cache." : ""}
      </p>
    </>
  );
}

function Empty({
  access,
  hasDocs,
  onPick,
  onAdd,
}: {
  access: string;
  hasDocs: boolean;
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
  if (!hasDocs)
    return (
      <div className="empty">
        <h2>Nothing to search yet</h2>
        <p>Add a PDF, Markdown or text file, and questions will be answered from it.</p>
        <button type="button" className="primary" onClick={onAdd}>
          Add documents
        </button>
      </div>
    );
  return (
    <div className="empty">
      <h2>Ask the documents</h2>
      <p>Every answer cites the passages it used. Try one of these, then open the steps to see how it was found.</p>
      <ul className="samples">
        {SAMPLE_QUESTIONS.map((q) => (
          <li key={q}>
            <button type="button" onClick={() => onPick(q)}>
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
