// A fictional flat vault and a scripted model for the migration tests (#54). All text is made up.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { FakeProvider, type FakeResponder } from "../../src/ingest/agent/fake.ts";
import type { AgentRequest } from "../../src/ingest/agent/provider.ts";
import type { KnowDeps } from "../../src/know/cli.ts";
import { tempVault, type TempVault } from "./vault.ts";
import { BOOTSTRAP_AREA } from "./pipeline.ts";
import { prose, staged } from "./staged.ts";

export const NOW = new Date("2026-12-03T02:00:00Z");
const CAPTURE = "Pasted text about planning agent workflows in small verified steps and keeping state in a file. ".repeat(12);

/** A note that meets the standard, unfiled, linking the career area. */
export function fullNote(name: string, desc: string, scope: string, o: { area?: boolean } = {}): string {
  const sec = (h: string): string => `## ${h}\n\n${prose(`${name} ${h}`, 260)}\n`;
  return [
    "---", `name: ${name}`, `description: ${desc}`, "type: resource", "kind: explanation", "created: 2026-09-01", "updated: 2026-09-01", `scope: ${scope}`, "---", "",
    ...["What it is", "Why it matters", "How it works", "Limits"].map(sec), ...(o.area === false ? [] : ["## Related\n\n- [[career]]\n"]), "## Sources\n\n- Pasted by hand.\n",
  ].join("\n");
}

const shallow = (name: string, desc: string, extra = ""): string =>
  `---\nname: ${name}\ndescription: ${desc}\ntype: resource\ncreated: 2026-09-01\nupdated: 2026-09-01\n---\n\nA few lines about ${name}. See [[career]].\n${extra}`;

export const FEEDBACK = "---\nname: always-name-the-owner\ndescription: a correction about naming owners\ntype: feedback\ncreated: 2026-09-01\nupdated: 2026-09-01\nscope: Covers naming owners. Leaves out everything else.\n---\n\nSay who owns a topic.\n\n**Why:** nobody knew.\n\n**How to apply:** name the owner in every scope line.\nSee [[career]].\n";

/** The fixture: every action the plan can propose, plus notes that link to each other. */
export function flatVault(): TempVault {
  return tempVault({
    "20-areas/career.md": BOOTSTRAP_AREA("career", "Work and career"),
    "20-areas/README.md": "readme",
    "control/research.local.yaml": "enabled: true\n", // off by default (#73); the question tests need it on
    "30-resources/baking/baking.md": "---\nname: baking\ndescription: Hub for baking.\ntype: hub\ncreated: 2026-09-01\nupdated: 2026-09-01\nscope: Covers baking. Leaves out cooking.\n---\n\n## Scope\n\nCovers baking.\n\n## Children\n\n<!-- know:children:start -->\n<!-- know:children:end -->\n\n## Known gaps\n\nNone.\n",
    "30-resources/baking/loaf-shaping.md": fullNote("loaf-shaping", "how a loaf is shaped before baking", "Covers loaf shaping. Leaves out crumb.", { area: false }),
    "40-archive/capture/agentic-post.md": CAPTURE,
    "30-resources/agentic-planning.md": shallow("agentic-planning", "planning agent work", "\n## Sources\n\n- Original capture: [[agentic-post]]\n"),
    "30-resources/ledger-habits.md": shallow("ledger-habits", "keeping a ledger"),
    "30-resources/crumb-guide.md": fullNote("crumb-guide", "how bread crumb structure forms in loaves", "Covers bread crumb structure in loaves."),
    "30-resources/crumb-primer.md": fullNote("crumb-primer", "how bread crumb structure forms in loaves", "Covers bread crumb structure in loaves."),
    "30-resources/tiny-stub.md": shallow("tiny-stub", "a placeholder left over").replace("A few lines about tiny-stub. See [[career]].", "Empty."),
    "30-resources/old-stub.md": shallow("old-stub", "an unused draft page").replace("A few lines about old-stub.", "Empty."),
    "30-resources/pantry-notes.md": fullNote("pantry-notes", "keeping a pantry stocked", "Covers pantry stock. Leaves out recipes."),
    "30-resources/always-name-the-owner.md": FEEDBACK,
    "30-resources/huge-note.md": `${fullNote("huge-note", "a very long note on two things", "Covers two things.")}\n${"Filler line that makes this note much too long for one note. ".repeat(170)}\n`,
    "20-areas/journal.md": `${BOOTSTRAP_AREA("journal", "Journal")}\nSee [[old-stub]] and [[crumb-primer]] and [[ledger-habits]].\n`,
  });
}

export const itemOf = (req: AgentRequest): string => /source="capture" name="([^"]*)"/.exec(req.userPrompt)?.[1] ?? "";
const stemOf = (n: string): string => n.replace(/\.[a-z]+$/, "");
const title = (n: string): string => { const s = stemOf(n).replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };

/** One scripted answer set per item, so each rebuilt note gets its own title. `huge-note` has two topics. */
export function responder(opts: { thin?: string[]; calls?: AgentRequest[] } = {}): FakeResponder {
  const per = new Map<string, FakeResponder>();
  return (req, n) => {
    opts.calls?.push(req);
    const item = itemOf(req);
    let r = per.get(item);
    if (!r) {
      const t = title(item);
      const two = stemOf(item) === "huge-note";
      r = staged({
        thin: opts.thin?.includes(stemOf(item)) ?? false,
        topics: two ? [{ title: "Sourdough starters" }, { title: "Pickling vegetables" }] : [{ title: t }],
        places: two ? [{ targets: ["career"] }, { targets: ["career"] }] : [{ targets: ["career"] }],
      });
      per.set(item, r);
    }
    return r(req, n);
  };
}

export interface Harness extends KnowDeps { stdout: string[]; stderr: string[]; provider: () => FakeProvider; fake: FakeProvider }

export function harness(root: string, opts: Parameters<typeof responder>[0] = {}, extra: Partial<KnowDeps> = {}): Harness {
  const fake = new FakeProvider(responder(opts));
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { root, today: () => "2026-12-03", out: (l) => stdout.push(l), err: (l) => stderr.push(l), stdout, stderr, provider: () => fake, fake, now: () => NOW, env: { MYCELIA_INGEST_ALLOW_PRIVATE: "1" }, ...extra } as Harness;
}

/** Every file in the vault except local state, by path. */
export function snapshot(root: string, skip: (rel: string) => boolean = (r) => r.startsWith(".state/")): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else if (!skip(r)) out[r] = readFileSync(path.join(root, r), "utf8");
    }
  };
  walk("");
  return out;
}
