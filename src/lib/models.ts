/**
 * Keeps model calls working when OpenAI retires a model or changes what a model accepts.
 *
 * 1. Retired model. A call to a deprecated model fails with 404 model_not_found. We then list the models this key
 *    can use and switch to the newest one of the SAME size: gpt-5-nano → gpt-5.4-nano, gpt-5-mini → gpt-5.4-mini.
 *    We never move up a size (nano → mini, or to a full model), so a retirement can't silently raise the bill.
 *    The swap is remembered for the life of the process and logged once; set SMALL_MODEL / ANSWER_MODEL to make
 *    it permanent.
 * 2. Unsupported reasoning effort. Newer GPT-5 models reject effort "minimal" (they use "none"). On that 400 we
 *    take the first value the error says is supported, remember it for that model, and retry.
 */
import { openai } from "./openai.js";

/** Configured model id → the model actually used in its place. */
const replacements = new Map<string, string>();
/** Model id → effort to send instead of the requested one. */
const effortOverrides = new Map<string, Map<string, string>>();

type ApiError = { status?: number; code?: string | null; param?: string | null; message?: string };

export function isModelGone(err: unknown): boolean {
  const e = err as ApiError;
  return e?.status === 404 && (e.code === "model_not_found" || /deprecated|does not exist/i.test(e.message ?? ""));
}

/** For a 400 on reasoning.effort, the first supported value named in the message, e.g. "none". */
export function supportedEffortFrom(err: unknown): string | undefined {
  const e = err as ApiError;
  if (e?.status !== 400 || e.code !== "unsupported_value" || !/reasoning\.effort|effort/.test(`${e.param} ${e.message}`)) {
    return undefined;
  }
  return /Supported values are:\s*'([^']+)'/.exec(e.message ?? "")?.[1];
}

/** "gpt-5.4-nano" → { version: [5, 4], size: "nano" }. Only plain aliases match: no dated snapshots or variants. */
const ALIAS = /^gpt-(\d+(?:\.\d+)?)(?:-(nano|mini))?$/;
function parse(id: string) {
  const m = ALIAS.exec(id);
  return m ? { version: m[1].split(".").map(Number), size: m[2] ?? "" } : undefined;
}
function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Newest available model of the same size as `retired`, or undefined if there is none. Pure, for tests. */
export function pickReplacement(retired: string, available: string[], exclude: Set<string> = new Set()) {
  const want = parse(retired);
  if (!want) return undefined;
  return available
    .filter((id) => !exclude.has(id) && parse(id)?.size === want.size)
    .sort((a, b) => compareVersions(parse(b)!.version, parse(a)!.version))[0];
}

async function findReplacement(configured: string, gone: Set<string>) {
  const available: string[] = [];
  for await (const m of openai.models.list()) available.push(m.id);
  return pickReplacement(configured, available, gone);
}

/**
 * Run `call` with the model to use for `configured`, recovering from a retired model or a rejected effort.
 * `call` receives the model id and the effort to send (undefined if no effort was asked for).
 */
export async function withModel<T>(
  configured: string,
  effort: string | undefined,
  call: (model: string, effort: string | undefined) => Promise<T>,
): Promise<T> {
  const gone = new Set<string>();
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = replacements.get(configured) ?? configured;
    const sendEffort = effort && (effortOverrides.get(model)?.get(effort) ?? effort);
    try {
      return await call(model, sendEffort);
    } catch (err) {
      if (isModelGone(err)) {
        gone.add(model);
        const next = await findReplacement(configured, gone);
        if (!next) {
          throw new Error(
            `Model "${model}" is retired and no newer model of the same size is available. Set SMALL_MODEL / ANSWER_MODEL to a current model.`,
            { cause: err },
          );
        }
        console.warn(`[models] "${model}" is retired; using "${next}" instead of "${configured}".`);
        replacements.set(configured, next);
        continue;
      }
      const supported = sendEffort ? supportedEffortFrom(err) : undefined;
      if (supported && effort && supported !== sendEffort) {
        console.warn(`[models] "${model}" rejects effort "${sendEffort}"; using "${supported}".`);
        if (!effortOverrides.has(model)) effortOverrides.set(model, new Map());
        effortOverrides.get(model)!.set(effort, supported);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Gave up calling "${configured}" after several model or effort substitutions.`);
}

/** GPT-5 and later accept `reasoning` and `text.verbosity`; older models reject them. */
export function isReasoningModel(model: string) {
  const major = Number(/^gpt-(\d+)/.exec(model)?.[1]);
  return major >= 5;
}
