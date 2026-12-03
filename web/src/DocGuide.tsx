import { useEffect, useRef } from "react";
import type { DocGuide, DocumentInfo } from "./api";

/**
 * What's in the knowledge base: per document, a summary, its topics and questions it can answer.
 * `guides` is null while the server is still writing them (first visit after indexing takes a few seconds).
 */
export function DocGuides({
  documents,
  guides,
  onPick,
  disabled,
}: {
  documents: DocumentInfo[];
  guides: DocGuide[] | null;
  onPick: (q: string) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="guides">
      {documents.map((d) => {
        const g = guides?.find((x) => x.name === d.name);
        return (
          <li key={d.name} className="guide">
            <div className="guide-head">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13" />
              </svg>
              <h3>{d.name}</h3>
              <span className="guide-count">{d.chunks.toLocaleString()} passages</span>
            </div>
            {g ? (
              <>
                <p className="guide-summary">{g.summary}</p>
                {g.topics.length > 0 && (
                  <ul className="guide-topics" aria-label="Topics covered">
                    {g.topics.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                )}
                <ul className="guide-questions" aria-label={`Questions about ${d.name}`}>
                  {g.questions.map((q) => (
                    <li key={q}>
                      <button type="button" onClick={() => onPick(q)} disabled={disabled}>
                        {q}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : guides === null ? (
              <div className="guide-loading" role="status">
                <span className="skeleton" style={{ width: "92%" }} />
                <span className="skeleton" style={{ width: "70%" }} />
                <span className="visually-hidden">Reading the document…</span>
              </div>
            ) : (
              <p className="guide-summary muted">No summary for this file yet. Ask about anything it covers.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The same guide in a dialog, opened from the document chips in the header. */
export function DocGuideDialog({
  open,
  onClose,
  ...props
}: {
  open: boolean;
  onClose: () => void;
} & Parameters<typeof DocGuides>[0]) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="upload guide-dialog" onClose={onClose} aria-labelledby="guide-title">
      <header>
        <h2 id="guide-title">What's in the documents</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <p className="guide-intro">Answers come only from these files. Pick a question or ask your own about these topics.</p>
      <DocGuides
        {...props}
        onPick={(q) => {
          onClose();
          props.onPick(q);
        }}
      />
    </dialog>
  );
}
