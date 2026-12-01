// A scripted fake for the staged pipeline (#52): answers plan, place, draft and
// review calls. Everything is fictional. Override a stage to test a failure.
import { structured, type FakeResponder } from "../../src/ingest/agent/fake.ts";
import type { AgentRequest } from "../../src/ingest/agent/provider.ts";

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
  background?: string[];
  [k: string]: unknown;
}

export interface Place {
  decision?: "new" | "owned";
  owner?: string;
  addition?: string;
  kind?: "concept" | "how-to" | "reference";
  branch?: string;
  proposed_branch?: string;
  targets?: string[];
  neighbours?: string[];
}

export interface Script {
  topics?: { title: string; covers?: string; questions?: string[] }[];
  thin?: boolean;
  /** One per topic, by index. */
  places?: Place[];
  /** Per topic title and draft attempt (0 is the first draft). */
  draft?: (title: string, attempt: number, req: AgentRequest) => DraftOverride;
  /** Per topic title and review attempt. Default: pass. */
  review?: (title: string, attempt: number, req: AgentRequest) => { verdict: "pass" | "fail"; findings?: { type: string; detail: string }[] };
  /** Replace a stage's answer entirely. */
  raw?: Partial<Record<"plan" | "place" | "draft" | "review", (req: AgentRequest) => unknown>>;
}

export function staged(script: Script = {}): FakeResponder {
  const topics = script.topics ?? [{ title: "Designing agentic workflows" }];
  const drafts = new Map<string, number>();
  const reviews = new Map<string, number>();
  const titleOf = (req: AgentRequest): string => /^Topic: (.*?) — /m.exec(req.userPrompt)?.[1] ?? "";
  return (req) => {
    const canary = canaryOf(req);
    const custom = script.raw?.[req.stage]?.(req);
    if (custom !== undefined) return structured(custom);
    switch (req.stage) {
      case "plan":
        return structured({
          canary, thin: script.thin ?? false, open_questions: script.thin ? ["What is the underlying concept?"] : [],
          topics: topics.map((t) => ({ title: t.title, covers: t.covers ?? `${t.title} and how it is used`, questions: t.questions ?? [`What is ${t.title}?`] })),
        });
      case "place":
        return structured({
          canary,
          placements: topics.map((_, i) => ({ topic: i, decision: "new", kind: "concept", branch: "", targets: ["career"], neighbours: [], ...(script.places?.[i] ?? {}) })),
        });
      case "draft": {
        const title = titleOf(req);
        const attempt = drafts.get(title) ?? 0;
        drafts.set(title, attempt + 1);
        const o = script.draft?.(title, attempt, req) ?? {};
        return structured({
          canary, description: `A guide to ${title.toLowerCase()}.`, covers: `${title.toLowerCase()}, what it is and how to use it`, leaves_out: [], aliases: [], background: [],
          what_it_is: prose(`what ${title} is`), why_it_matters: prose(`why ${title} matters`), how_it_works: prose(`how ${title} works`),
          how_to_apply: prose(`applying ${title}`), worked_example: prose(`a worked example of ${title}`), limits: prose(`the limits of ${title}`),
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
    }
  };
}
