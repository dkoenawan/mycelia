// `mycelia know hubs`: generated children, operator text untouched, idempotent (#50).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fillChildren } from "../../src/notes/domain/hubs.ts";
import { tempVault } from "../helpers/vault.ts";
import { checkApartFromParents, hub, know, resource } from "../helpers/know.ts";

const R = "30-resources";
const snapshot = (root: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const e of readdirSync(path.join(root, rel))) {
      const r = rel ? `${rel}/${e}` : e;
      if (statSync(path.join(root, r)).isDirectory()) walk(r);
      else out[r] = readFileSync(path.join(root, r), "utf8");
    }
  };
  walk(R);
  return out;
};

test("hubs are scaffolded for L1 and L2 folders, with children from descriptions, and attachments/ is not a hub", async () => {
  const v = tempVault({
    [`${R}/baking/crumb.md`]: resource("crumb", { desc: "how crumb forms" }),
    [`${R}/baking/bread/loaf.md`]: resource("loaf", { desc: "shaping a loaf" }),
    [`${R}/attachments/pic.png`]: "x",
  });
  try {
    const r = await know(v.root, "hubs");
    assert.equal(r.code, 0);
    assert.equal(r.lines.at(-1), "know hubs: 2 hubs, 2 created, 0 updated, 0 skipped");
    const l1 = readFileSync(path.join(v.root, R, "baking/baking.md"), "utf8");
    assert.match(l1, /<!-- know:children:start -->\n- \[\[bread\]\] — Hub for the bread branch\.\n- \[\[crumb\]\] — how crumb forms\n<!-- know:children:end -->/);
    assert.match(l1, /type: hub\ncreated: 2026-12-01/);
    assert.match(readFileSync(path.join(v.root, R, "baking/bread/bread.md"), "utf8"), /- \[\[loaf\]\] — shaping a loaf/);
    assert.deepEqual(Object.keys(snapshot(v.root)).filter((p) => p.includes("attachments")), [`${R}/attachments/pic.png`]);
  } finally { v.done(); }
});

test("running twice gives identical bytes; the second run changes nothing", async () => {
  const v = tempVault({ [`${R}/a/x.md`]: resource("x", { desc: "first" }), [`${R}/a/b/y.md`]: resource("y", { desc: "second" }) });
  try {
    await know(v.root, "hubs");
    const first = snapshot(v.root);
    const again = await know(v.root, "hubs");
    assert.deepEqual(snapshot(v.root), first);
    assert.equal(again.lines.at(-1), "know hubs: 2 hubs, 0 created, 0 updated, 0 skipped");
  } finally { v.done(); }
});

test("only the text between the markers changes; scope, known gaps and everything else stay", async () => {
  const operator = hub("a", "- [[stale]] — old", "Operator's own scope text.").replace("None.", "Operator's gaps: nothing on rye.");
  const v = tempVault({ [`${R}/a/a.md`]: operator, [`${R}/a/x.md`]: resource("x", { desc: "fresh note" }) });
  try {
    await know(v.root, "hubs");
    const after = readFileSync(path.join(v.root, R, "a/a.md"), "utf8");
    assert.equal(after, operator.replace("- [[stale]] — old", "- [[x]] — fresh note"));
    assert.equal((await know(v.root, "hubs")).lines.at(-1), "know hubs: 1 hub, 0 created, 0 updated, 0 skipped");
  } finally { v.done(); }
});

test("a hub without markers is skipped, left untouched, and exits 1", async () => {
  const text = "---\nname: a\ndescription: d\ntype: hub\n---\n\n## Scope\n\nMine.\n";
  const v = tempVault({ [`${R}/a/a.md`]: text, [`${R}/a/x.md`]: resource("x") });
  try {
    const r = await know(v.root, "hubs");
    assert.equal(r.code, 1);
    assert.match(r.lines[0] ?? "", /30-resources\/a\/a\.md: skipped: no <!-- know:children:start -->/);
    assert.equal(readFileSync(path.join(v.root, R, "a/a.md"), "utf8"), text);
  } finally { v.done(); }
});

test("fillChildren: empty list, and missing or reversed markers", () => {
  const t = hub("a");
  assert.match(fillChildren(t, []) ?? "", /start -->\n_No notes yet\._\n<!-- know:children:end/);
  assert.equal(fillChildren("no markers", ["- x"]), null);
  assert.equal(fillChildren("<!-- know:children:end --> <!-- know:children:start -->", ["- x"]), null);
});

test("unknown subcommand and extra arguments exit 2", async () => {
  const { run } = await import("../../src/know.ts");
  const { deps } = await import("../helpers/know.ts");
  const d = deps("/nonexistent");
  assert.equal(await run(["bogus"], d), 2);
  assert.equal(await run(["check", "extra"], d), 2);
  assert.equal(await run(["hubs", "extra"], d), 2);
  assert.match(d.stderr.join("\n"), /usage: mycelia know/);
});

test("hubs then check: a freshly scaffolded branch is clean except the operator's missing scope and the parents", async () => {
  const v = tempVault({ [`${R}/a/x.md`]: resource("x") });
  try {
    await know(v.root, "hubs");
    assert.deepEqual(await checkApartFromParents(v.root), [`${R}/a/a.md: scope: missing \`scope\`: one line saying what it covers, and what it leaves out and which slug owns that`]);
    assert.equal((await know(v.root, "check")).lines.at(-1), "know check: 2 resource notes, 3 problems", "the hub and the note have no parent yet");
  } finally { v.done(); }
});
