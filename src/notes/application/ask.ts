// The reader call (#66, ADR-0011 amendment): questions about the vault go to one
// provider call (stage "read") whose only tools are map, find, near and open, in
// its own context. It returns a short answer per question, citing the notes it
// used. Code caps each answer and checks every cited slug against the same index
// the tools read, so what reaches a caller is bounded and traceable however large
// the vault or a note is.
import path from "node:path";
import { AgentItemError, type AgentProvider, type ToolCall, type VaultAccess } from "../../ingest/agent/provider.ts";
import { buildPrompt, type BuiltPrompt } from "../../ingest/prompt.ts";
import { parseRawOutput, type Validation } from "../../ingest/stages.ts";
import { readIndex } from "../adapters/disk.ts";
import type { KnowIndex } from "../domain/model.ts";
import { KnowReader } from "./reader.ts";

/** Characters in one answer: what comes back to the caller, whatever the reader read. */
export const ANSWER_MAX = 1200;
export const MAX_QUESTIONS = 12;
export const MAX_CITES = 8;
/** The reader's own spend: turns and wall time. */
export const READ_LIMITS = { maxTurns: 30, timeoutMs: 600_000 } as const;

export interface Question {
  /** Short and unique within one call; the answer carries it back. */
  id: string;
  text: string;
}
export interface Cite {
  slug: string;
  heading?: string;
}
export interface CitedAnswer {
  id: string;
  answer: string;
  cites: Cite[];
}

const str = (max: number, min = 1): Record<string, unknown> => ({ type: "string", minLength: min, maxLength: max });

export const READ_SCHEMA = {
  type: "object",
  properties: {
    canary: { type: "string", minLength: 1, maxLength: 64 },
    answers: {
      type: "array", maxItems: MAX_QUESTIONS,
      items: {
        type: "object",
        properties: {
          id: str(40),
          answer: str(ANSWER_MAX),
          cites: { type: "array", maxItems: MAX_CITES, items: { type: "object", properties: { slug: str(200), heading: str(200, 0) }, required: ["slug"] } },
        },
        required: ["id", "answer", "cites"],
      },
    },
    injection_suspected: { type: "boolean" },
  },
  required: ["canary", "answers"],
} as const;

const isInside = (child: string, parent: string): boolean => {
  const r = path.relative(parent, child);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

/** The index the reader's tools serve: the vault's notes minus anything the access excludes. */
export function readerIndex(access: VaultAccess): KnowIndex {
  const index = readIndex(access.root);
  return { ...index, notes: index.notes.filter((n) => !access.excluded.some((ex) => isInside(path.join(access.root, n.path), ex))) };
}

/** The reader call's prompt: each question in its own untrusted block, named by its id. */
export function readPrompt(questions: readonly Question[]): BuiltPrompt {
  return buildPrompt("read", (w) => ["Questions, each answered once by its id:", "", ...questions.flatMap((q) => [w("question", q.id, q.text), ""])]);
}

const oneLineOf = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();

/** Accept the reader's output only if it answers exactly the questions asked, within the cap, citing notes that exist. */
export function validateRead(x: unknown, c: { canary: string; all: readonly string[]; ids: readonly string[]; slugOf: (slug: string) => string | undefined }): Validation<{ answers: CitedAnswer[]; injectionSuspected: boolean }> {
  const problems: string[] = [];
  const bad = (field: string, p: string): void => { problems.push(`${field}: ${p}`); };
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ok: false, problems: ["output: not a JSON object"] };
  const o = x as Record<string, unknown>;
  if (o["canary"] !== c.canary) bad("canary", "doesn't match this call's canary");
  const clean = (field: string, v: unknown, max: number): string => {
    if (typeof v !== "string") { bad(field, "must be a string"); return ""; }
    if (v.length > max) bad(field, `longer than ${String(max)} characters`);
    if (c.all.some((n) => v.includes(n))) bad(field, "contains a nonce");
    return v.trim();
  };
  const answers: CitedAnswer[] = [];
  const raw = o["answers"];
  if (!Array.isArray(raw)) bad("answers", "must be a list");
  else raw.forEach((a: unknown, i) => {
    const label = `answers[${String(i)}]`;
    if (!a || typeof a !== "object" || Array.isArray(a)) { bad(label, "must be an object"); return; }
    const e = a as Record<string, unknown>;
    const id = typeof e["id"] === "string" ? e["id"] : "";
    if (!c.ids.includes(id)) { bad(`${label}.id`, `${JSON.stringify(id)} isn't a question that was asked`); return; }
    if (answers.some((b) => b.id === id)) { bad(`${label}.id`, `${JSON.stringify(id)} is answered twice`); return; }
    const answer = clean(`${label}.answer`, e["answer"], ANSWER_MAX);
    if (answer === "") bad(`${label}.answer`, "empty");
    const cites: Cite[] = [];
    const rc = e["cites"];
    if (!Array.isArray(rc)) bad(`${label}.cites`, "must be a list");
    else {
      if (rc.length > MAX_CITES) bad(`${label}.cites`, `more than ${String(MAX_CITES)} items`);
      rc.forEach((ct: unknown, k) => {
        const cl = `${label}.cites[${String(k)}]`;
        if (!ct || typeof ct !== "object" || Array.isArray(ct)) { bad(cl, "must be an object"); return; }
        const co = ct as Record<string, unknown>;
        const slug = clean(`${cl}.slug`, co["slug"], 200);
        const canon = c.slugOf(slug);
        if (canon === undefined) { bad(`${cl}.slug`, `${JSON.stringify(slug)} isn't a note in the vault`); return; }
        const heading = co["heading"] === undefined ? "" : oneLineOf(clean(`${cl}.heading`, co["heading"], 200));
        if (!cites.some((y) => y.slug === canon && (y.heading ?? "") === heading)) cites.push(heading === "" ? { slug: canon } : { slug: canon, heading });
      });
    }
    answers.push({ id, answer, cites });
  });
  for (const id of c.ids) if (!answers.some((a) => a.id === id) && Array.isArray(raw)) bad("answers", `no answer for ${JSON.stringify(id)}`);
  const inj = o["injection_suspected"];
  if (inj !== undefined && typeof inj !== "boolean") bad("injection_suspected", "must be a boolean");
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { answers: c.ids.map((id) => answers.find((a) => a.id === id)).filter((a): a is CitedAnswer => a !== undefined), injectionSuspected: inj === true } };
}

export interface ReadResult {
  answers: CitedAnswer[];
  injectionSuspected: boolean;
  usage: Record<string, number>;
  toolCalls: ToolCall[];
}

/** Ask the vault. Throws AgentItemError when the reader fails or its answer is invalid; ProviderUnavailable passes through. */
export async function askVault(provider: AgentProvider, access: VaultAccess, questions: readonly Question[]): Promise<ReadResult> {
  if (questions.length === 0) return { answers: [], injectionSuspected: false, usage: {}, toolCalls: [] };
  if (questions.length > MAX_QUESTIONS) throw new Error(`askVault: at most ${String(MAX_QUESTIONS)} questions per call`);
  const built = readPrompt(questions);
  const reader = new KnowReader(readerIndex(access));
  const res = await provider.run({ stage: "read", systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: READ_SCHEMA, access, ...READ_LIMITS });
  const v = validateRead(res.output ?? parseRawOutput(res.rawText), { canary: built.canary, all: [built.canary, built.blockNonce], ids: questions.map((q) => q.id), slugOf: (s) => reader.slugOf(s) });
  if (!v.ok) throw new AgentItemError(`read: the reader's answer is invalid: ${v.problems.join("; ")}`);
  return { ...v.value, usage: res.usage, toolCalls: res.toolCalls };
}

/** Answers as one data block's text, for a prompt. */
export function renderAnswers(questions: readonly Question[], answers: readonly CitedAnswer[]): string {
  return questions.map((q) => {
    const a = answers.find((x) => x.id === q.id);
    const cites = a && a.cites.length > 0 ? `\n(notes: ${a.cites.map((c) => (c.heading ? `${c.slug}#${c.heading}` : c.slug)).join(", ")})` : "";
    return `Q: ${q.text}\nA: ${a?.answer ?? "(no answer)"}${cites}`;
  }).join("\n\n");
}
