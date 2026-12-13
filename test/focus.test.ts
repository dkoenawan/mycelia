// #38: the quarterly focus group, run on a temp vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { currentFocus, run, type Deps } from "../src/focus/cli.ts";
import { parse, parseQuarter, proposeFocus, render, validate } from "../src/focus/model.ts";
import { parse as parseGoals } from "../src/goals/domain/parse.ts";
import { REPO_ROOT } from "../src/lib/paths.ts";
import { tempVault, type TempVault } from "./helpers/vault.ts";

const GOALS = `---
name: 2027-goals
description: x
type: vision
year: 2027
status: signed-off
signed_off: 2026-12-20
created: 2026-12-01
updated: 2026-12-20
---

## Main goal: Run a marathon

### Pillar: Endurance

- Run weekly

### Pillar: Strength

## Secondary goals

- Read 24 books
`;

function setup(): { v: TempVault; deps: Deps; out: string[]; err: string[] } {
  const v = tempVault({ "01-vision/2027-goals.md": GOALS });
  copyFileSync(path.join(REPO_ROOT, ".gitignore"), path.join(v.root, ".gitignore"));
  execFileSync("git", ["init", "-q"], { cwd: v.root });
  const out: string[] = [];
  const err: string[] = [];
  return { v, out, err, deps: { root: v.root, clock: { today: () => "2027-01-03" }, out: (l) => out.push(l), err: (l) => err.push(l) } };
}

test("draft proposes maintain for every pillar and secondary goal, then confirm needs a target for focus", async () => {
  const { v, deps, err } = setup();
  assert.equal(await run(["draft", "2027-q1"], deps), 0);
  const draftPath = path.join(v.root, "00-inbox/2027-q1-focus.md");
  const f = parse(readFileSync(draftPath, "utf8"));
  assert.deepEqual(f.pillars.map((e) => [e.label, e.status]), [["Run a marathon > Endurance", "maintain"], ["Run a marathon > Strength", "maintain"]]);
  assert.deepEqual(f.secondaryGoals.map((e) => [e.label, e.status]), [["Read 24 books", "maintain"]]);

  const edited = readFileSync(draftPath, "utf8").replace("- maintain: Run a marathon > Endurance", "- focus: Run a marathon > Endurance").replace("- maintain: Read 24 books", "- paused: Read 24 books");
  v.write("00-inbox/2027-q1-focus.md", edited);
  assert.equal(await run(["confirm", "2027-q1"], deps), 1, "focus without a target is refused");
  assert.match(err.join("\n"), /has errors/);
  assert.ok(existsSync(draftPath));

  v.write("00-inbox/2027-q1-focus.md", edited.replace("Endurance\n", "Endurance — target: 3 runs a week\n"));
  assert.equal(await run(["confirm", "2027-q1"], deps), 0);
  assert.ok(!existsSync(draftPath));
  const cur = await currentFocus(v.root, { year: 2027, q: 1 });
  assert.ok(!cur.none);
  if (!cur.none) {
    assert.equal(cur.focus.status, "confirmed");
    assert.equal(cur.focus.pillars[0]?.target, "3 runs a week");
    assert.equal(cur.focus.secondaryGoals[0]?.status, "paused");
  }
  v.done();
});

test("a paused status is valid and yields no warning or error", () => {
  const goals = parseGoals(GOALS);
  const f = proposeFocus(goals, { year: 2027, q: 1 }, null);
  f.pillars.forEach((e) => (e.status = "paused"));
  f.secondaryGoals.forEach((e) => (e.status = "paused"));
  const problems = validate(parse(render(f, { created: "2027-01-01", updated: "2027-01-01" })), goals, { year: 2027, q: 1 });
  assert.deepEqual(problems.filter((p) => p.severity === "error"), []);
  assert.ok(!problems.some((p) => /fail/i.test(p.message)));
});

test("validate flags a missing, unknown and duplicate status", () => {
  const goals = parseGoals(GOALS);
  const f = proposeFocus(goals, { year: 2027, q: 1 }, null);
  f.pillars = [{ label: "Run a marathon > Endurance", status: "maintain", target: null }, { label: "Run a marathon > Endurance", status: "paused", target: null }, { label: "Nope", status: "paused", target: null }];
  const msgs = validate(f, goals, { year: 2027, q: 1 }).map((p) => p.message).join("\n");
  assert.match(msgs, /more than one status/);
  assert.match(msgs, /"Nope" isn't in the 2027 goals/);
  assert.match(msgs, /"Run a marathon > Strength" has no status/);
});

test("next quarter's draft carries the previous confirmed statuses; focus keeps its target", async () => {
  const { v, deps } = setup();
  await run(["draft", "2027-q1"], deps);
  const p = path.join(v.root, "00-inbox/2027-q1-focus.md");
  v.write("00-inbox/2027-q1-focus.md", readFileSync(p, "utf8").replace("- maintain: Run a marathon > Endurance", "- focus: Run a marathon > Endurance — target: 10k"));
  assert.equal(await run(["confirm", "2027-q1"], deps), 0);
  assert.equal(await run(["draft", "2027-q2"], deps), 0);
  const f = parse(readFileSync(path.join(v.root, "00-inbox/2027-q2-focus.md"), "utf8"));
  assert.equal(f.pillars[0]?.status, "focus");
  assert.equal(f.pillars[0]?.target, "10k");
  v.done();
});

test("draft refuses without signed-off goals or over an existing draft; bad usage exits 2", async () => {
  const { v, deps } = setup();
  assert.equal(await run(["draft", "2028-q1"], deps), 1);
  assert.equal(await run(["draft", "2027-q1"], deps), 0);
  assert.equal(await run(["draft", "2027-q1"], deps), 1);
  assert.equal(await run(["draft", "2027-q5"], deps), 2);
  assert.equal(await run(["show", "2027-q1"], deps), 1);
  assert.equal(parseQuarter("2027-q3")?.q, 3);
  v.done();
});
