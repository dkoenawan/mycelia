// A migration into a branch that doesn't exist yet creates its hubs (#102).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run } from "../../src/know.ts";
import { PLAN_REL } from "../../src/migrate/model.ts";
import { flatVault, harness } from "../helpers/migrate.ts";

test("a move into a new two-level branch creates both hubs, the parent first, and the parent lists the child", async () => {
  const v = flatVault();
  try {
    assert.equal(await run(["migrate", "plan"], harness(v.root)), 0);
    const f = path.join(v.root, PLAN_REL);
    const text = readFileSync(f, "utf8")
      .replace("branches:\n", "branches:\n  - path: household\n    description: Running a home.\n    scope: Covers the home. Leaves out work.\n  - path: household/pantry\n    description: Stocking a pantry.\n    scope: Covers the pantry. Leaves out recipes.\n")
      .replace(/(slug: pantry-notes[\s\S]*?\n {4}to: )[a-z-]+/, "$1household/pantry");
    writeFileSync(f, text);
    let journal = "";
    const h = harness(v.root, {}, { onApplyStep: () => { journal ||= readFileSync(path.join(v.root, ".state/ingest-inbox/journal.json"), "utf8"); } });
    assert.equal(await run(["migrate", "apply", "--only", "pantry-notes"], h), 0, `${h.stdout.join("\n")}\n${h.stderr.join("\n")}`);
    const { ops } = JSON.parse(journal) as { ops: { op: string; path?: string; dst?: string }[] };
    assert.deepEqual(ops.map((o) => `${o.op} ${o.path ?? o.dst ?? ""}`), [
      "move 30-resources/household/pantry/pantry-notes.md", "create 30-resources/household/household.md", "create 30-resources/household/pantry/pantry.md",
    ]);
    const read = (rel: string): string => readFileSync(path.join(v.root, rel), "utf8");
    assert.ok(read("30-resources/household/household.md").includes("start -->\n- [[pantry]] — Stocking a pantry.\n<!--"));
    assert.match(read("30-resources/household/household.md"), /^scope: Covers the home\. Leaves out work\.$/m);
    assert.ok(read("30-resources/household/pantry/pantry.md").includes("start -->\n- [[pantry-notes]] — keeping a pantry stocked\n<!--"));
  } finally { v.done(); }
});
