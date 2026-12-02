import { useState, type ReactNode } from "react";
import type { AskEvent } from "./api";

/**
 * The pipeline trace: one row per event, placed on one of six lanes. A single path runs through the rows, so the
 * route the question took is visible at a glance — including the jump back to Search when the judge asks for a retry.
 */

const LANES = ["Guard", "Rewrite", "Search", "Answer", "Judge", "Output"] as const;
const LANE_GAP = 20; // px between lanes (keep in sync with --lane-gap in styles.css)
const DOT_Y = 11; // px from the top of a row to its dot

export interface TimedEvent {
  event: AskEvent;
  at: number; // ms since the question was asked
}

interface Row {
  lane: number;
  title: ReactNode;
  tone?: "pass" | "fail";
  details?: ReactNode;
  at: number;
}

const laneX = (lane: number) => 6 + lane * LANE_GAP;

function describe({ event: e, at }: TimedEvent): Row | null {
  switch (e.type) {
    case "input_guard": {
      const rel = e.relevance === null ? "no matching passages" : `closest passage ${e.relevance.toFixed(2)}`;
      return {
        lane: 0,
        at,
        tone: e.allowed ? undefined : "fail",
        title: e.allowed ? <>Question allowed <Muted>({rel})</Muted></> : <>Question blocked <Muted>({rel})</Muted></>,
        details: e.piiMasked ? <p>{e.piiMasked} personal detail(s) masked before anything else saw the question.</p> : undefined,
      };
    }
    case "translated": {
      const t = e.translated;
      const n = 4 + t.subQuestions.length; // original + rewritten + step-back + HyDE + sub-questions
      return {
        lane: 1,
        at,
        title: <>Rewrote the question into {n} searches</>,
        details: (
          <dl className="kv">
            <dt>Rewritten</dt>
            <dd>{t.rewritten}</dd>
            <dt>Broader question</dt>
            <dd>{t.stepBack}</dd>
            <dt>Sub-questions</dt>
            <dd>
              <ul>{t.subQuestions.map((q) => <li key={q}>{q}</li>)}</ul>
            </dd>
            <dt>Hypothetical answer (HyDE)</dt>
            <dd className="hyde">{t.hydeDoc}</dd>
          </dl>
        ),
      };
    }
    case "retrieved": {
      const best = e.top[0]?.rrfScore ?? 1;
      return {
        lane: 2,
        at,
        title: (
          <>
            {e.searchTexts} searches found {e.unique} passages, kept the top {e.top.length}
          </>
        ),
        details: (
          <ol className="hits">
            {e.top.map((h, i) => (
              <li key={i}>
                <span className="hit-where">{h.page ? `${h.source}, p. ${h.page}` : h.source}</span>
                <span className="hit-bar" aria-hidden="true">
                  <span style={{ width: `${(h.rrfScore / best) * 100}%` }} />
                </span>
                <span className="hit-agree" title="How many of the searches returned this passage">
                  {h.foundBy}/{e.searchTexts}
                </span>
              </li>
            ))}
          </ol>
        ),
      };
    }
    case "answered":
      return { lane: 3, at, title: <>Drafted an answer from the passages</> };
    case "judged": {
      const v = e.attempt.verdict;
      const pass = v.score >= 6;
      return {
        lane: 4,
        at,
        tone: pass ? "pass" : "fail",
        title: (
          <>
            Graded <strong>{v.score}/10</strong> {pass ? "— accepted" : "— below 6, will retry"}
          </>
        ),
        details:
          v.score < 9 ? (
            <dl className="kv">
              <dt>What was weak</dt>
              <dd>{v.whatWentWrong}</dd>
              {v.missingInfo && (
                <>
                  <dt>Missing</dt>
                  <dd>{v.missingInfo}</dd>
                </>
              )}
            </dl>
          ) : undefined,
      };
    }
    case "retrying":
      return {
        lane: 2,
        at,
        title: e.newKeywords.length ? (
          <>Searching again with {e.newKeywords.length} new terms</>
        ) : (
          <>Searching again</>
        ),
        details: e.newKeywords.length ? <p className="terms">{e.newKeywords.join(", ")}</p> : undefined,
      };
    case "output_guard":
      return {
        lane: 5,
        at,
        title: e.redacted ? <>Hid {e.redacted} sensitive value(s) in the answer</> : <>Answer checked, nothing to hide</>,
      };
    case "cache_hit":
      return null; // shown as a note above the trace
  }
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="muted">{children}</span>;
}

function formatAt(ms: number) {
  return `+${(ms / 1000).toFixed(1)}s`;
}

export function Trace({ events, pending }: { events: TimedEvent[]; pending: boolean }) {
  const cached = events.some((t) => t.event.type === "cache_hit");
  const rows = events.map(describe).filter((r): r is Row => r !== null);
  const width = laneX(LANES.length - 1) + 6;

  return (
    <div className="trace">
      <div className="lane-legend" style={{ width }} aria-hidden="true">
        {LANES.map((name, i) => (
          <span key={name} style={{ left: laneX(i) }} title={name}>
            {name}
          </span>
        ))}
      </div>
      {cached && <p className="cache-note">Same question asked before: this run is replayed from cache, at no cost.</p>}
      {rows.length === 0 && !pending && <p className="muted trace-empty">Each step of the next answer will appear here.</p>}
      <ol className="trace-rows" style={{ ["--lanes-w" as string]: `${width}px` }}>
        {rows.map((row, i) => (
          <TraceRow
            key={i}
            row={row}
            prevLane={i === 0 ? row.lane : rows[i - 1].lane}
            last={i === rows.length - 1 && !pending}
            width={width}
          />
        ))}
        {pending && (
          <li className="trace-row waiting">
            <span className="lanes" style={{ width }} />
            <span className="row-body muted">Working…</span>
          </li>
        )}
      </ol>
    </div>
  );
}

function TraceRow({ row, prevLane, last, width }: { row: Row; prevLane: number; last: boolean; width: number }) {
  const [open, setOpen] = useState(false);
  const x = laneX(row.lane);
  const px = laneX(prevLane);
  const body = (
    <>
      <span className="row-stage">{LANES[row.lane]}</span>
      <span className="row-title">{row.title}</span>
      <span className="row-at">{formatAt(row.at)}</span>
    </>
  );
  return (
    <li className={`trace-row${row.tone ? ` ${row.tone}` : ""}`}>
      <span className="lanes" style={{ width }} aria-hidden="true">
        <svg width={width} height={DOT_Y + 5}>
          <line className="hop" x1={px} y1={0} x2={x} y2={DOT_Y} pathLength={1} />
          <circle cx={x} cy={DOT_Y} r={4.5} />
        </svg>
        {!last && <span className="tail" style={{ left: x - 1, top: DOT_Y }} />}
      </span>
      <div className="row-body">
        {row.details ? (
          <button type="button" className="row-head" aria-expanded={open} onClick={() => setOpen(!open)}>
            {body}
            <span className="chev" aria-hidden="true" />
          </button>
        ) : (
          <div className="row-head static">{body}</div>
        )}
        {open && row.details && <div className="row-details">{row.details}</div>}
      </div>
    </li>
  );
}
