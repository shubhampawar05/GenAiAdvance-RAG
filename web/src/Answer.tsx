import { useState, type ReactNode } from "react";
import type { Source } from "./api";

/**
 * Renders the model's answer: paragraphs, bullet/numbered lists, `code`, **bold**, and [n] citations as buttons
 * that open the cited passage. Builds React elements only (no innerHTML), so model output can't inject markup.
 */
export function Answer({ text, sources }: { text: string; sources: Source[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const toggle = (n: number) => setOpen(open === n ? null : n);
  const cite = (n: number) =>
    sources[n - 1] ? (
      <button
        type="button"
        className={`cite${open === n ? " active" : ""}`}
        onClick={() => toggle(n)}
        aria-expanded={open === n}
        aria-label={`Source ${n}: ${label(sources[n - 1])}`}
      >
        {n}
      </button>
    ) : (
      <span className="cite missing">{n}</span>
    );

  return (
    <div className="answer">
      <div className="answer-text">{blocks(text, cite)}</div>
      {sources.length > 0 && (
        <div className="sources">
          <span className="sources-label">Sources</span>
          <ol>
            {sources.map((s, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`source-chip${open === i + 1 ? " active" : ""}`}
                  onClick={() => toggle(i + 1)}
                  aria-expanded={open === i + 1}
                >
                  <span className="source-n">{i + 1}</span>
                  {label(s, false)}
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {open !== null && sources[open - 1] && (
        <figure className="passage">
          <figcaption>
            <span className="source-n">{open}</span> {label(sources[open - 1])}
            <button type="button" className="passage-close" onClick={() => setOpen(null)} aria-label="Close passage">
              ×
            </button>
          </figcaption>
          <blockquote>{sources[open - 1].text.trim()}</blockquote>
        </figure>
      )}
    </div>
  );
}

/**
 * "book.pdf, pages 3–4 · Event Loop" (matches chunkLocation on the server). The source chips leave the section
 * out to stay one short line; the opened passage shows it.
 */
function label(s: Source, withSection = true): string {
  let where = s.source;
  if (s.page) where += s.pageEnd && s.pageEnd !== s.page ? `, pages ${s.page}–${s.pageEnd}` : `, page ${s.page}`;
  if (withSection && s.section) where += ` · ${s.section}`;
  return where;
}

type Cite = (n: number) => ReactNode;

/** Split into paragraphs and lists. */
function blocks(text: string, cite: Cite): ReactNode[] {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(" "), cite)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it, cite)}</li>);
    out.push(list.ordered ? <ol key={out.length}>{items}</ol> : <ul key={out.length}>{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (!line) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out;
}

/** `code`, **bold**, and [1] / [2][3] citations. */
function inline(text: string, cite: Cite): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[(\d+)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) parts.push(<code key={m.index}>{m[1]}</code>);
    else if (m[2] !== undefined) parts.push(<strong key={m.index}>{m[2]}</strong>);
    else parts.push(<span key={m.index}>{cite(Number(m[3]))}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
