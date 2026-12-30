// `know migrate apply` end to end on a fictional flat vault, with a scripted model (#54).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { run } from "../../src/know.ts";
import { describeEntry } from "../../src/migrate/cli.ts";
import { unresolvedLinks } from "../../src/migrate/links.ts";
import { FakeResearch } from "../../src/notes/adapters/research.ts";
import { Ledger } from "../../src/notes/adapters/ledger.ts";
import { LEDGER_REL } from "../../src/notes/domain/layout.ts";
import { flatVault, harness, itemOf, responder, snapshot } from "../helpers/migrate.ts";
import { canaryOf } from "../helpers/staged.ts";
import { FakeProvider, structured } from "../../src/notes/adapters/fake.ts";
import { know } from "../know/fixtures.ts";
import { parsePlan, PLAN_REL } from "../../src/migrate/model.ts";
import { readIndex } from "../../src/notes/adapters/vault-files.ts";

const THIN = { thin: ["ledger-habits"] };

async function planned(root: string, opts: Parameters<typeof harness>[1] = THIN): Promise<ReturnType<typeof harness>> {
  const h = harness(root, opts);
  assert.equal(await run(["migrate", "plan"], h), 0, h.stderr.join("\n"));
  return h;
}

const actionOf = (root: string): Record<string, string> => {
  const parsed = parsePlan(readFileSync(path.join(root, PLAN_REL), "utf8"), new Set(["baking", "career-notes"]));
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.problems.join("\n"));
  return Object.fromEntries(parsed.plan.entries.map((e) => [e.slug, e.action]));
};

/** Edit one entry's lines in the plan file (the operator's job). */
function editPlan(root: string, fn: (text: string) => string): void {
  const f = path.join(root, PLAN_REL);
  writeFileSync(f, fn(readFileSync(f, "utf8")));
}

test("plan proposes one action per resource and the branches, and writes only the plan file", async () => {
  const v = flatVault();
  try {
    const before = snapshot(v.root);
    await planned(v.root);
    assert.deepEqual(snapshot(v.root), before);
    assert.deepEqual(actionOf(v.root), {
      "agentic-planning": "rebuild", "always-name-the-owner": "move", "loaf-shaping": "keep", "crumb-guide": "move", "huge-note": "move",
      "ledger-habits": "rewrite", "old-stub": "rewrite", "pantry-notes": "move", "tiny-stub": "retire", "crumb-primer": "merge",
    });
    const text = readFileSync(path.join(v.root, PLAN_REL), "utf8");
    assert.match(text, /branches:\n {2}- path: career-notes/);
    assert.match(text, /questions:\n {6}- What is the underlying concept\?/);
  } finally { v.done(); }
});

test("plan run twice on an unchanged vault gives the same plan and asks the model nothing the second time", async () => {
  const v = flatVault();
  try {
    const h = await planned(v.root);
    const first = readFileSync(path.join(v.root, PLAN_REL), "utf8");
    const calls = h.fake.requests.length;
    assert.ok(calls > 0);
    const h2 = harness(v.root, THIN);
    assert.equal(await run(["migrate", "plan"], h2), 0);
    assert.equal(h2.fake.requests.length, 0);
    assert.equal(readFileSync(path.join(v.root, PLAN_REL), "utf8"), first);
    // A changed note is asked about again; the operator's edit to an unchanged note's questions is kept.
    editPlan(v.root, (t) => t.replace("      - What is Old stub?\n", ""));
    writeFileSync(path.join(v.root, "30-resources/ledger-habits.md"), `${readFileSync(path.join(v.root, "30-resources/ledger-habits.md"), "utf8")}One more line.\n`);
    const h3 = harness(v.root, THIN);
    assert.equal(await run(["migrate", "plan"], h3), 0);
    assert.equal(h3.fake.requests.length, 1);
    assert.ok(!readFileSync(path.join(v.root, PLAN_REL), "utf8").includes("What is Old stub?"));
  } finally { v.done(); }
});

test("plan drops a question that holds a machine detail, and counts it", async () => {
  const v = flatVault();
  try {
    const h = harness(v.root, THIN);
    const inner = h.fake;
    const orig = inner.run.bind(inner);
    inner.run = async (req) => {
      const r = await orig(req);
      if (req.stage !== "plan" || !JSON.stringify(req.userPrompt).includes("ledger-habits")) return r;
      const o = r.output as { open_questions: string[] };
      return { ...r, output: { ...o, open_questions: ["How does 10.0.0.12 serve the ledger?", ...o.open_questions] } };
    };
    assert.equal(await run(["migrate", "plan"], h), 0);
    const text = readFileSync(path.join(v.root, PLAN_REL), "utf8");
    assert.ok(!text.includes("10.0.0.12"));
    assert.match(text, /questions_dropped: 1/);
  } finally { v.done(); }
});

test("apply --dry-run prints every write, writes nothing and sends nothing to a model", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const before = snapshot(v.root, () => false);
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--dry-run"], h), 0);
    assert.deepEqual(snapshot(v.root, () => false), before);
    assert.equal(h.fake.requests.length, 0);
    const out = h.stdout.join("\n");
    assert.match(out, /move crumb-guide/);
    assert.match(out, /move 30-resources\/crumb-guide\.md -> 30-resources\/career-notes\/crumb-guide\.md/);
    assert.match(out, /rebuild agentic-planning[\s\S]*source: 40-archive\/capture\/agentic-post\.md/);
    assert.match(out, /web search may be sent only these questions:\n {4}- What is the underlying concept\?/);
    assert.match(out, /retire tiny-stub[\s\S]*move 30-resources\/tiny-stub\.md -> 40-archive\/notes\/tiny-stub-2026-12-03\.md/);
    assert.match(out, /new branch career-notes/);
  } finally { v.done(); }
});

test("apply: know check is clean and no link that resolved before is broken", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    // Length alone never splits a note (#66); the operator asks for one.
    editPlan(v.root, (t) => t.replace(/(slug: huge-note[\s\S]*?action: )move(\n[\s\S]*?\n {4}to: [a-z-]+\n)/, "$1split$2    questions: []\n"));
    const original = snapshot(v.root);
    const unresolvedBefore = unresolvedLinks(v.root);
    const h = harness(v.root, THIN);
    const code = await run(["migrate", "apply"], h);
    assert.equal(code, 0, `${h.stdout.join("\n")}\n${h.stderr.join("\n")}`);
    for (const k of unresolvedLinks(v.root)) assert.ok(unresolvedBefore.has(k), `broken: ${k}`);
    assert.deepEqual((await know(v.root, "check")).lines, [`know check: ${String(readIndex(v.root).notes.filter((n) => n.kind === "resource").length)} resource notes, 0 problems`]);
    const after = snapshot(v.root);
    // Old versions are kept, byte for byte, under a name that doesn't clash.
    assert.equal(after["40-archive/notes/agentic-planning-2026-12-03.md"], original["30-resources/agentic-planning.md"]);
    assert.equal(after["40-archive/notes/ledger-habits-2026-12-03.md"], original["30-resources/ledger-habits.md"]);
    assert.equal(after["40-archive/notes/tiny-stub-2026-12-03.md"], original["30-resources/tiny-stub.md"]);
    assert.equal(after["40-archive/notes/crumb-primer-2026-12-03.md"], original["30-resources/crumb-primer.md"]);
    // A correction is moved, never rewritten.
    assert.equal(after["30-resources/career-notes/always-name-the-owner.md"], original["30-resources/always-name-the-owner.md"]);
    assert.equal(after["30-resources/baking/loaf-shaping.md"], original["30-resources/baking/loaf-shaping.md"]);
    // Rebuilt, rewritten and merged notes keep their names; the split makes two.
    for (const s of ["agentic-planning", "ledger-habits", "crumb-guide", "huge-note"]) assert.ok(after[`30-resources/career-notes/${s}.md`], s);
    assert.equal(Object.keys(after).filter((k) => /^30-resources\/career-notes\/(huge-note|pickling-vegetables)/.test(k)).length >= 2, true);
    assert.ok(after["30-resources/career-notes/career-notes.md"]?.includes("[[crumb-guide]]"));
    // The area link follows the note, and a link to a merged note now points at its owner.
    assert.ok(!after["20-areas/journal.md"]?.includes("[[crumb-primer]]"));
    assert.ok(after["20-areas/journal.md"]?.includes("[[crumb-guide]]"));
    assert.equal(h.stdout.filter((l) => /^(BLOCKED|FAILED)/.test(l)).length, 0, h.stdout.join("\n"));
  } finally { v.done(); }
});

test("apply twice: the second run finds every entry already done and changes nothing", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    assert.equal(await run(["migrate", "apply"], harness(v.root, THIN)), 0);
    const done = snapshot(v.root);
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply"], h), 0);
    assert.equal(h.fake.requests.length, 0);
    assert.deepEqual(snapshot(v.root), done);
    assert.match(h.stdout.join("\n"), /9 already done, 1 kept/);
  } finally { v.done(); }
});

test("--only applies one entry and leaves the rest", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const before = snapshot(v.root);
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "pantry-notes"], h), 0);
    const after = snapshot(v.root);
    const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]).sort();
    assert.deepEqual(changed, ["30-resources/career-notes/career-notes.md", "30-resources/career-notes/pantry-notes.md", "30-resources/pantry-notes.md"]);
    assert.equal(await run(["migrate", "apply", "--only", "nope"], harness(v.root)), 2);
  } finally { v.done(); }
});

test("apply refuses while the ingester holds its lock, and changes nothing", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    mkdirSync(path.join(v.root, ".state/ingest-inbox"), { recursive: true });
    writeFileSync(path.join(v.root, ".state/ingest-inbox/lock"), `${JSON.stringify({ pid: process.pid, hostname: os.hostname(), started: new Date().toISOString() })}\n`);
    const before = snapshot(v.root, () => false);
    const h = harness(v.root, THIN, { now: () => new Date() });
    assert.equal(await run(["migrate", "apply"], h), 3);
    assert.match(h.stderr.join("\n"), /ingester holds its lock/);
    assert.deepEqual(snapshot(v.root, () => false), before);
  } finally { v.done(); }
});

test("an operator correction is never given to a model, even if the plan says rewrite", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    editPlan(v.root, (t) => t.replace(/(slug: always-name-the-owner[\s\S]*?action: )move/, "$1rewrite").replace(/(slug: always-name-the-owner[\s\S]*?\n {4}to: [a-z-]+\n)/, "$1    questions: []\n"));
    const before = readFileSync(path.join(v.root, "30-resources/always-name-the-owner.md"), "utf8");
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "always-name-the-owner"], h), 1);
    assert.match(h.stdout.join("\n"), /BLOCKED rewrite always-name-the-owner: blocked \(an operator correction/);
    assert.equal(h.fake.requests.length, 0);
    assert.equal(readFileSync(path.join(v.root, "30-resources/always-name-the-owner.md"), "utf8"), before);
  } finally { v.done(); }
});

test("a note edited after the plan is refused, not overwritten", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const f = path.join(v.root, "30-resources/ledger-habits.md");
    writeFileSync(f, `${readFileSync(f, "utf8")}An edit made by hand.\n`);
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "ledger-habits"], h), 1);
    assert.match(h.stdout.join("\n"), /changed after the plan was made/);
    assert.ok(readFileSync(f, "utf8").includes("An edit made by hand."));
  } finally { v.done(); }
});

test("a rewrite sends only the questions left in the plan", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const research = new FakeResearch(null);
    const h = harness(v.root, THIN, { research });
    assert.equal(await run(["migrate", "apply", "--only", "ledger-habits"], h), 0, h.stdout.join("\n"));
    assert.deepEqual(research.requests[0]?.topics.flatMap((t) => t.questions), ["What is the underlying concept?", "What is Ledger habits?"]);
    assert.deepEqual(research.requests[0]?.openQuestions, []);
  } finally { v.done(); }
  const w = flatVault();
  try {
    await planned(w.root);
    editPlan(w.root, (t) => t.replace(/(slug: ledger-habits[\s\S]*?questions:\n)( {6}- [^\n]*\n)+/, "$1"));
    const research = new FakeResearch(null);
    const h = harness(w.root, THIN, { research });
    assert.equal(await run(["migrate", "apply", "--only", "ledger-habits"], h), 0, h.stdout.join("\n"));
    assert.deepEqual(research.requests[0]?.topics.flatMap((t) => t.questions), [], "the operator deleted both");
  } finally { w.done(); }
});

test("a held entry writes the ask a held capture gets, with the findings and the last draft; the note is untouched; landing later archives the ask (#66)", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const base = responder(THIN);
    const fake = new FakeProvider((req, n) => (req.stage === "review" && itemOf(req) === "agentic-post.md"
      ? structured({ canary: canaryOf(req), verdict: "fail", findings: [{ type: "missing-content", detail: "The planning loop is never shown end to end." }] })
      : base(req, n)));
    const before = readFileSync(path.join(v.root, "30-resources/agentic-planning.md"), "utf8");
    const h = harness(v.root, THIN, { provider: () => fake });
    assert.equal(await run(["migrate", "apply", "--only", "agentic-planning"], h), 1, h.stdout.join("\n"));
    assert.match(h.stdout.join("\n"), /^HELD rebuild agentic-planning: held \(held \(review-failed\): see 00-inbox\/2026-12-03-migrate-agentic-planning\.md\)$/m);
    assert.equal(readFileSync(path.join(v.root, "30-resources/agentic-planning.md"), "utf8"), before);
    const ask = readFileSync(path.join(v.root, "00-inbox/2026-12-03-migrate-agentic-planning.md"), "utf8");
    assert.match(ask, /ingest_reason: review-failed/);
    assert.match(ask, /- `missing-content: The planning loop is never shown end to end\.`/);
    assert.match(ask, /## Last drafts\n[\s\S]*### agentic-planning\n\n````markdown\n---\nname: agentic-planning\n/);
    const rec = new Ledger(path.join(v.root, LEDGER_REL)).itemRecords("migrate:agentic-planning").at(-1);
    assert.equal(rec?.outcome, "held");
    assert.ok(rec?.findings?.some((f) => f.includes("never shown end to end")));
    // A rerun the same day rewrites the one ask instead of adding another.
    assert.equal(await run(["migrate", "apply", "--only", "agentic-planning"], harness(v.root, THIN, { provider: () => fake })), 1);
    assert.equal(readdirSync(path.join(v.root, "00-inbox")).filter((f) => f.includes("migrate-agentic-planning")).length, 1);
    // Once the entry lands, its ask is resolved: moved to the archive, the inbox left clear.
    assert.equal(await run(["migrate", "apply", "--only", "agentic-planning"], harness(v.root, THIN)), 0);
    assert.equal(readdirSync(path.join(v.root, "00-inbox")).some((f) => f.includes("migrate-agentic-planning")), false);
    assert.ok(existsSync(path.join(v.root, "40-archive/capture/2026-12-03-migrate-agentic-planning.md")));
  } finally { v.done(); }
});

test("a failed entry's ledger record still carries what its model calls cost (#66)", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    const base = responder(THIN);
    const fake = new FakeProvider(async (req, n) => {
      const r = req.stage === "draft" && itemOf(req) === "agentic-post.md" ? structured({ canary: "wrong" }) : await base(req, n);
      return { ...r, usage: { costUsd: 0.01 } };
    });
    assert.equal(await run(["migrate", "apply", "--only", "agentic-planning"], harness(v.root, THIN, { provider: () => fake })), 1);
    const rec = new Ledger(path.join(v.root, LEDGER_REL)).itemRecords("migrate:agentic-planning").at(-1);
    assert.equal(rec?.outcome, "failed");
    assert.ok((rec?.usage?.["costUsd"] ?? 0) > 0.03, JSON.stringify(rec?.usage));
  } finally { v.done(); }
});

test("retire points links at its redirect, or is blocked while notes link to it", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    editPlan(v.root, (t) => t.replace(/(slug: old-stub[\s\S]*?action: )rewrite/, "$1retire").replace(/(slug: old-stub[\s\S]*?\n {4}to: [a-z-]+\n)/, "$1"));
    const h = harness(v.root, THIN);
    await run(["migrate", "apply", "--only", "old-stub"], h);
    assert.match(h.stdout.join("\n"), /BLOCKED retire old-stub: blocked \(1 note links to \[\[old-stub\]\] \(20-areas\/journal\.md\)/);
    assert.ok(existsSync(path.join(v.root, "30-resources/old-stub.md")));
    editPlan(v.root, (t) => t.replace(/(slug: old-stub\n)/, "$1    redirect: pantry-notes\n"));
    const h2 = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "old-stub"], h2), 0, h2.stdout.join("\n"));
    assert.ok(!existsSync(path.join(v.root, "30-resources/old-stub.md")));
    assert.ok(readFileSync(path.join(v.root, "20-areas/journal.md"), "utf8").includes("[[pantry-notes]]"));
  } finally { v.done(); }
});

test("retire with a redirect writes its folder's hub once, when the hub also links to the note (#82)", async () => {
  const v = flatVault();
  try {
    const hub = path.join(v.root, "30-resources/baking/baking.md");
    writeFileSync(hub, readFileSync(hub, "utf8").replace("Covers baking.\n\n## Children", "Covers baking. Start with [[loaf-shaping]].\n\n## Children"));
    await planned(v.root);
    editPlan(v.root, (t) => t.replace(/(slug: loaf-shaping\n[\s\S]*?action: )keep/, "$1retire").replace(/(slug: loaf-shaping\n)/, "$1    redirect: pantry-notes\n"));
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "loaf-shaping"], h), 0, `${h.stdout.join("\n")}\n${h.stderr.join("\n")}`);
    assert.match(h.stdout.join("\n"), /1 applied/);
    assert.equal(existsSync(path.join(v.root, ".state/ingest-inbox/journal.json")), false);
    assert.ok(!existsSync(path.join(v.root, "30-resources/baking/loaf-shaping.md")));
    const after = readFileSync(hub, "utf8");
    assert.match(after, /Start with \[\[pantry-notes\]\]/, "the link rewrite survives the hub rebuild");
    assert.ok(!after.includes("[[loaf-shaping]]"), "nothing links to the retired note");
  } finally { v.done(); }
});

test("a note an earlier run only moved is still rebuilt or rewritten later, not skipped as done (#81)", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    assert.equal(actionOf(v.root)["pantry-notes"], "move");
    assert.equal(await run(["migrate", "apply", "--only", "pantry-notes"], harness(v.root, THIN)), 0);
    const moved = "30-resources/career-notes/pantry-notes.md";
    assert.ok(existsSync(path.join(v.root, moved)));
    // The operator asks for a rewrite of the moved note: same bytes as when it was moved.
    editPlan(v.root, (t) => t.replace(/(slug: pantry-notes\n {4}path: )\S+/, `$1${moved}`).replace(/(slug: pantry-notes\n[\s\S]*?action: )move/, "$1rewrite\n    questions: []"));
    const h = harness(v.root, THIN);
    await run(["migrate", "apply", "--only", "pantry-notes"], h);
    const out = h.stdout.join("\n");
    assert.doesNotMatch(out, /already \(applied by an earlier run\)/, out);
    assert.match(out, /rewrite pantry-notes: (applied|held|failed)/, out);
    // A rerun of an action that did land is still skipped.
    const h2 = harness(v.root, THIN);
    editPlan(v.root, (t) => t.replace(/(slug: pantry-notes\n {4}path: )\S+/, "$130-resources/pantry-notes.md").replace(/(slug: pantry-notes\n[\s\S]*?action: )rewrite\n {4}questions: \[\]/, "$1move"));
    await run(["migrate", "apply", "--only", "pantry-notes"], h2);
    assert.match(h2.stdout.join("\n"), /move pantry-notes: already \(applied by an earlier run\)/);
  } finally { v.done(); }
});

test("a branch named for an existing note is refused: its hub would make the name ambiguous", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    editPlan(v.root, (t) => t.replaceAll("career-notes", "career"));
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply", "--only", "pantry-notes"], h), 1);
    assert.match(h.stdout.join("\n"), /hub named \[\[career\]\]/);
    assert.ok(existsSync(path.join(v.root, "30-resources/pantry-notes.md")));
  } finally { v.done(); }
});

test("an invalid plan is listed in full and nothing is changed", async () => {
  const v = flatVault();
  try {
    await planned(v.root);
    editPlan(v.root, (t) => t.replace("action: keep", "action: frobnicate").replace(/(slug: pantry-notes[\s\S]*?to: )career-notes/, "$1elsewhere").replace("slug: tiny-stub", "slug: tiny-stub\n    to: ghost-branch\n    x: 1"));
    const before = snapshot(v.root, () => false);
    const h = harness(v.root, THIN);
    assert.equal(await run(["migrate", "apply"], h), 2);
    const err = h.stderr.join("\n");
    assert.match(err, /unknown action "frobnicate"/);
    assert.match(err, /branch "elsewhere" doesn't exist/);
    assert.deepEqual(snapshot(v.root, () => false), before);
  } finally { v.done(); }
});

// --- The crash gate: kill apply at any operation, rerun, get the uninterrupted vault ---

const CHILD = path.join(import.meta.dirname, "..", "helpers", "migrate-child.ts");

test("killing apply at an operation and rerunning gives the same vault as an uninterrupted run", async () => {
  const ref = flatVault();
  let steps = 0;
  let want: Record<string, string>;
  try {
    await planned(ref.root);
    const h = harness(ref.root, THIN, { onApplyStep: () => { steps++; } });
    assert.equal(await run(["migrate", "apply"], h), 0, h.stdout.join("\n"));
    want = snapshot(ref.root);
  } finally { ref.done(); }
  assert.ok(steps > 20, `expected a run with many operations, got ${String(steps)}`);
  for (const k of [0, 1, 3, Math.floor(steps / 3), Math.floor(steps / 2), steps - 2, steps - 1]) {
    const v = flatVault();
    try {
      await planned(v.root);
      const child = spawnSync(process.execPath, [CHILD, v.root, String(k)], { encoding: "utf8" });
      assert.equal(child.signal, "SIGKILL", `killed at ${String(k)}: ${child.stderr}`);
      const h = harness(v.root, THIN);
      assert.equal(await run(["migrate", "apply"], h), 0, `rerun after kill at ${String(k)}\n${h.stdout.join("\n")}\n${h.stderr.join("\n")}`);
      assert.deepEqual(snapshot(v.root), want, `kill at operation ${String(k)}`);
      assert.equal(existsSync(path.join(v.root, ".state/ingest-inbox/journal.json")), false);
    } finally { v.done(); }
  }
});

test("the runbook and the reference name every step and command the CLI has", () => {
  const book = readFileSync(path.join(import.meta.dirname, "../../docs/how-to/migrate-resources.md"), "utf8");
  for (const s of ["Update the checkout", "Pause the capture job", "Plan", "Edit the plan", "Dry-run", "Apply one entry", "Apply the rest", "Rebuild the hubs and check", "Resume the capture job"]) assert.match(book, new RegExp(`^## \\d\\. ${s}`, "m"));
  for (const c of ["know migrate plan", "know migrate apply --dry-run", "know migrate apply --only", "know hubs", "know check"]) assert.ok(book.includes(c), c);
  // Each step says what good looks like.
  assert.equal((book.match(/^Good:/gm) ?? []).length, 9);
  assert.ok(!/\/home\/|\/Users\//.test(book));
});

test("the dry run says a merge writes into the owner's folder, wherever the merged note was (#55)", () => {
  const entry = { slug: "loser", path: "30-resources/b/loser.md", sha256: "0".repeat(64), action: "merge" as const, why: "overlaps", merge_into: "owner" };
  const owner = { slug: "owner", path: "30-resources/owner.md", sha256: "0".repeat(64), action: "move" as const, why: "m", to: "a" };
  const lines = describeEntry(entry, "2026-12-03", owner).join("\n");
  assert.match(lines, /create 30-resources\/a\/owner\.md/);
  assert.match(describeEntry(entry, "2026-12-03", { ...owner, action: "keep", path: "30-resources/c/owner.md", to: undefined } as never).join("\n"), /create 30-resources\/c\/owner\.md/);
});

test("questions left empty because research was off are asked for once it is on (#73)", async () => {
  const v = flatVault();
  try {
    v.write("control/research.local.yaml", "enabled: false\n");
    const h = harness(v.root);
    assert.equal(await run(["migrate", "plan"], h), 0);
    assert.equal(h.fake.requests.length, 0, "research off: no question call");
    v.write("control/research.local.yaml", "enabled: true\n");
    assert.equal(await run(["migrate", "plan"], h), 0);
    assert.ok(h.fake.requests.length > 0);
    assert.match(readFileSync(path.join(v.root, ".state/know/migrate-plan.yaml"), "utf8"), /questions:\n {6}- What is /);
    assert.equal(readFileSync(path.join(v.root, ".state/know/migrate-plan.yaml"), "utf8").includes("research_off"), false);
  } finally { v.done(); }
});
