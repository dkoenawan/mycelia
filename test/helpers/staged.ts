// A scripted fake for the staged pipeline (#52): answers plan, place, draft and
// review calls. Everything is fictional. Override a stage to test a failure.
import { structured, type FakeResponder } from "../../src/notes/adapters/fake.ts";
import type { AgentRequest, Stage } from "../../src/notes/application/ports.ts";
import { fieldOf, type Kind } from "../../src/notes/application/stages.ts";
import { KIND_SECTIONS } from "../../src/notes/domain/model.ts";

/** The canary from a request's system prompt. */
export function canaryOf(req: AgentRequest): string {
  return /"canary": exactly the string ([0-9a-f]{16})/.exec(req.systemPrompt)?.[1] ?? "";
}

const SENTENCES = [
  "Each step is checked before the next one starts, so a mistake is caught where it was made.",
  "A small, named unit of work is easier to verify than a long run of mixed changes.",
  "The gate runs before anything lands, and a failing gate reverts the work it covers.",
  "Keep the state in a file that is committed, so a missed day costs nothing to recover.",
];

/** About `n` characters of plain prose that is specific to `label`. */
export function prose(label: string, n = 300): string {
  let out = `On ${label}: `;
  for (let i = 0; out.length < n; i++) out += `${SENTENCES[i % SENTENCES.length] ?? ""} `;
  return out.trim();
}

export interface DraftOverride {
  description?: string;
  covers?: string;
  leaves_out?: { slug: string; what: string }[];
  aliases?: string[];
  [k: string]: unknown;
}

export interface Place {
  decision?: "standalone" | "fold" | "widen";
  reason?: string;
  owner?: string;
  addition?: string;
  widened_title?: string;
  widened_covers?: string;
  /** The broader note, as the model names it. */
  parent?: string;
  /** The folder of a hub, as a short way to name that hub as the parent. */
  branch?: string;
  proposed_branch?: string;
  targets?: string[];
  fills?: string;
  neighbours?: string[];
}

export interface Script {
  topics?: { title: string; kind?: Kind; covers?: string; questions?: string[] }[];
  thin?: boolean;
  /** First principles the plan names, and where place puts each (by index). */
  principles?: { title: string; stated?: boolean; used_by?: number[] }[];
  principlePlaces?: { owner?: string; addition?: string; parent?: string; branch?: string }[];
  /** New subject pages the place step proposes. */
  pages?: { name: string; area: string; description?: string; scope?: string }[];
  /** One per topic, by index. */
  places?: Place[];
  /** Per topic title and draft attempt (0 is the first draft). */
  draft?: (title: string, attempt: number, req: AgentRequest) => DraftOverride;
  /** Per topic title and review attempt. Default: pass. */
  review?: (title: string, attempt: number, req: AgentRequest) => { verdict: "pass" | "fail"; findings?: { type: string; detail: string }[] };
  /** The fold stage's answer, given the whole note it was shown. */
  fold?: (note: string, attempt: number, req: AgentRequest) => { body?: string; contradictions?: { existing: string; added: string }[]; scope?: string; related?: string[] };
  /** URLs a search finds (default none). */
  search?: (query: string, req: AgentRequest) => string[];
  /** The reader's answer to one question, by its text (default: the vault has nothing on it). */
  read?: (question: string, req: AgentRequest) => { answer: string; cites?: { slug: string; heading?: string }[] };
  /** Usage reported with every answer (tokens, cost), to test the ledger. */
  usage?: Record<string, number>;
  /** Replace a stage's answer entirely. */
  raw?: Partial<Record<Stage, (req: AgentRequest) => unknown>>;
}

/** `branch: "baking/bread"` is the parent `bread`, the hub of that folder. */
function underHub<T extends { parent?: string; branch?: string }>({ branch, ...rest }: T): Omit<T, "branch"> & { parent: string } {
  return { ...rest, parent: rest.parent ?? branch?.split("/").pop() ?? "" };
}

/** The body of a whole note (everything after the frontmatter). */
export function splitBody(note: string): string {
  const m = /^---\n[\s\S]*?\n---\n/.exec(note);
  return m ? note.slice(m[0].length) : note;
}

export function staged(script: Script = {}): FakeResponder {
  const topics = script.topics ?? [{ title: "Designing agentic workflows" }];
  const drafts = new Map<string, number>();
  const reviews = new Map<string, number>();
  const folds = new Map<string, number>();
  const titleOf = (req: AgentRequest): string => /^Topic: (.*?) — /m.exec(req.userPrompt)?.[1] ?? "";
  return (req) => {
    const r = answer(req);
    const usage = script.usage;
    if (!usage) return r;
    return Promise.resolve(r).then((x) => ({ ...x, usage: { ...usage } }));
  };
  function answer(req: AgentRequest): ReturnType<FakeResponder> {
    const canary = canaryOf(req);
    const custom = script.raw?.[req.stage]?.(req);
    if (custom !== undefined) return structured(custom);
    switch (req.stage) {
      case "plan":
        return structured({
          canary, thin: script.thin ?? false, principles: (script.principles ?? []).map((p) => ({ title: p.title, covers: `how ${p.title.toLowerCase()} works`, questions: [`How does ${p.title.toLowerCase()} work?`], stated: p.stated ?? true, used_by: p.used_by ?? [0] })), open_questions: script.thin ? ["What is the underlying concept?"] : [],
          topics: topics.map((t) => ({ title: t.title, kind: t.kind ?? "explanation", covers: t.covers ?? `${t.title} and how it is used`, questions: t.questions ?? [`What is ${t.title}?`] })),
        });
      case "search": {
        const query = /<<<UNTRUSTED-[0-9a-f]+ source="question"[^\n]*>>>\n([\s\S]*?)\n<<<END/.exec(req.userPrompt)?.[1] ?? "";
        return structured({ canary, urls: script.search?.(query, req) ?? [] });
      }
      case "read": {
        const qs = [...req.userPrompt.matchAll(/source="question" name="([^"]*)">>>\n([\s\S]*?)\n<<<END/g)];
        return structured({ canary, answers: qs.map((m) => ({ id: m[1], cites: [], ...(script.read?.(m[2] ?? "", req) ?? { answer: `No note covers ${m[2] ?? ""}.` }) })) });
      }
      case "place":
        return structured({
          canary,
          principles: (script.principles ?? []).map((_, i) => ({ principle: i, reason: "the steps rest on it", owner: "", addition: "", ...underHub(script.principlePlaces?.[i] ?? {}) })),
          ...(script.pages ? { pages: script.pages.map((p) => ({ description: `About ${p.name.toLowerCase()}.`, scope: `Covers ${p.name.toLowerCase()}. Leaves out cooking.`, ...p })) } : {}),
          placements: [...req.userPrompt.matchAll(/^- topic \d+ /gm)].map((_, i) => ({ topic: i, decision: "standalone", reason: "complete and specific in itself", targets: ["career"], neighbours: [], ...underHub(script.places?.[i] ?? {}) })),
        });
      case "fold": {
        const note = /source="note" name="[^"]*">>>\n([\s\S]*?)\n<<<END-UNTRUSTED/.exec(req.userPrompt)?.[1] ?? "";
        const key = titleOf(req);
        const attempt = folds.get(key) ?? 0;
        folds.set(key, attempt + 1);
        const o = script.fold?.(note, attempt, req) ?? {};
        const body = splitBody(note);
        return structured({ canary, contradictions: [], body: body.replace(/^(?=## Sources$)|$(?![\s\S])/m, `\n### Added\n\n${prose(`the fold of ${key}`, 200)}\n\n`), scope: "", related: [], ...o });
      }
      case "draft": {
        const title = titleOf(req);
        const attempt = drafts.get(title) ?? 0;
        drafts.set(title, attempt + 1);
        const o = script.draft?.(title, attempt, req) ?? {};
        const kind = (/^Type: ([a-z-]+)\./m.exec(req.userPrompt)?.[1] ?? "explanation") as Kind;
        return structured({
          canary, description: `A guide to ${title.toLowerCase()}.`, covers: `${title.toLowerCase()}, what it is and how to use it`, leaves_out: [], aliases: [],
          ...Object.fromEntries(KIND_SECTIONS[kind].order.map((h) => [fieldOf(h), prose(`${h} of ${title}`)])),
          ...o,
        });
      }
      case "review": {
        const title = titleOf(req);
        const attempt = reviews.get(title) ?? 0;
        reviews.set(title, attempt + 1);
        const r = script.review?.(title, attempt, req) ?? { verdict: "pass" as const };
        return structured({ canary, verdict: r.verdict, findings: r.findings ?? [] });
      }
      case "parents":
        return structured({ canary, parents: [] });
    }
  }
}
