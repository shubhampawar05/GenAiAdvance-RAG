import type { TimedEvent } from "./Trace";

/**
 * The pipeline as a node graph: Guard → Rewrite → Search → Answer → Judge → Output, with the judge's retry loop
 * drawn as an arc back to Search. Nodes fill in as events arrive; the stage currently running pulses.
 */

const STAGES = ["Guard", "Rewrite", "Search", "Answer", "Judge", "Output"] as const;
const W = 380;
const PAD = 26;
const STEP = (W - PAD * 2) / (STAGES.length - 1);
const CY = 62;
const R = 11;
const nodeX = (i: number) => PAD + i * STEP;

type NodeState = "idle" | "active" | "done" | "pass" | "fail";

interface GraphModel {
  states: NodeState[];
  edges: boolean[]; // edges[i] = edge from i to i+1 traversed
  ms: (number | null)[];
  retries: number;
  scores: number[];
  retryActive: boolean;
}

function model(events: TimedEvent[], pending: boolean): GraphModel {
  const states: NodeState[] = STAGES.map(() => "idle");
  const ms: (number | null)[] = STAGES.map(() => null);
  const scores: number[] = [];
  let retries = 0;
  let prevAt = 0;
  let last = -1; // last stage reached
  let next = 0; // stage expected next while pending
  let blocked = false;

  const reach = (i: number, at: number, state: NodeState = "done") => {
    states[i] = state;
    ms[i] = (ms[i] ?? 0) + Math.max(0, at - prevAt);
    prevAt = at;
    last = Math.max(last, i);
  };

  for (const { event: e, at } of events) {
    switch (e.type) {
      case "cache_hit":
        break;
      case "input_guard":
        reach(0, at, e.allowed ? "done" : "fail");
        blocked = !e.allowed;
        next = 1;
        break;
      case "translated":
        reach(1, at);
        next = 2;
        break;
      case "retrieved":
        reach(2, at);
        next = 3;
        break;
      case "answered":
        reach(3, at);
        next = 4;
        break;
      case "judged": {
        const pass = e.attempt.verdict.score >= 6;
        scores.push(e.attempt.verdict.score);
        reach(4, at, pass ? "pass" : "fail");
        next = pass ? 5 : 2;
        break;
      }
      case "retrying":
        retries++;
        prevAt = at;
        next = 2;
        break;
      case "output_guard":
        reach(5, at);
        next = -1;
        break;
    }
  }

  if (pending && !blocked && next >= 0) states[next] = "active";
  const edges = STAGES.slice(0, -1).map((_, i) => i < last);
  const retryActive = pending && next === 2 && retries > 0 && states[2] === "active";
  return { states, edges, ms, retries, scores, retryActive };
}

const fmt = (ms: number | null) => (ms === null ? "" : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

export function PipelineGraph({ events, pending }: { events: TimedEvent[]; pending: boolean }) {
  const g = model(events, pending);
  const jx = nodeX(4);
  const sx = nodeX(2);
  const arcY = CY - 46;
  const arc = `M ${jx} ${CY - R} C ${jx} ${arcY}, ${sx} ${arcY}, ${sx} ${CY - R}`;
  const showArc = g.retries > 0;

  return (
    <figure className="graph" aria-label="Pipeline progress">
      <svg viewBox={`0 0 ${W} 108`} role="img" aria-hidden="true">
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 L8 4 L0 8 z" className="arrowhead" />
          </marker>
        </defs>

        {/* retry loop: always faintly present, solid once used */}
        <path d={arc} className={`g-arc${showArc ? " on" : ""}${g.retryActive ? " live" : ""}`} markerEnd="url(#arrow)" />
        <text x={(jx + sx) / 2} y={arcY + 4} textAnchor="middle" className={`g-arc-label${showArc ? " on" : ""}`}>
          {showArc ? `retry ×${g.retries} · ${g.scores.join(" → ")}` : "retry if score < 6"}
        </text>

        {STAGES.slice(0, -1).map((_, i) => (
          <line
            key={i}
            x1={nodeX(i) + R}
            y1={CY}
            x2={nodeX(i + 1) - R}
            y2={CY}
            className={`g-edge${g.edges[i] ? " on" : ""}`}
            pathLength={1}
          />
        ))}

        {STAGES.map((name, i) => {
          const st = g.states[i];
          return (
            <g key={name} className={`g-node ${st}`}>
              {st === "active" && <circle cx={nodeX(i)} cy={CY} r={R} className="g-pulse" />}
              <circle cx={nodeX(i)} cy={CY} r={R} className="g-dot" />
              {(st === "done" || st === "pass") && (
                <path
                  d={`M ${nodeX(i) - 4.5} ${CY} l 3 3 l 6 -6.5`}
                  className="g-check"
                />
              )}
              {st === "fail" && (
                <path
                  d={`M ${nodeX(i) - 3.5} ${CY - 3.5} l 7 7 M ${nodeX(i) + 3.5} ${CY - 3.5} l -7 7`}
                  className="g-check"
                />
              )}
              <text x={nodeX(i)} y={CY + R + 15} textAnchor="middle" className="g-label">
                {name}
              </text>
              <text x={nodeX(i)} y={CY + R + 28} textAnchor="middle" className="g-ms">
                {st === "active" ? "running" : fmt(g.ms[i])}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
