// What filing a capture does to the hubs (#102): only the hub of the note's own folder, and never a new one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { listCapture } from "../../src/capture/adapters/items.ts";
import { processItem } from "../../src/capture/application/process.ts";
import { hub, resource } from "../helpers/know.ts";
import { BOOTSTRAP_AREA, makeContext } from "../helpers/pipeline.ts";
import { staged } from "../helpers/staged.ts";
import { tempVault } from "../helpers/vault.ts";

const POST = "Pasted text about reading ledgers in plain words. ".repeat(12);
const L1 = "30-resources/baking/baking.md";
const L2 = "30-resources/baking/bread/bread.md";
// Out of date on purpose: anything that regenerated it would change it.
const BAKING = hub("baking", "- [[stale]] — out of date");

/** File one capture into `branch`, or under the note named at its end; `before` runs once drafting has started, after the branch was offered. */
async function file(branch: string, files: Record<string, string>, before: (root: string) => void, check: (root: string) => void): Promise<void> {
  const v = tempVault({ "20-areas/career.md": BOOTSTRAP_AREA("career", "Work and career"), "00-inbox/capture/post.md": POST, [L1]: BAKING, ...files });
  try {
    const answer = staged({ topics: [{ title: "Reading ledgers" }], places: [{ branch, targets: ["career"] }] });
    const ctx = await makeContext(v.root, (req, n) => { if (req.stage === "review") before(v.root); return answer(req, n); });
    const item = (await listCapture(v.root)).find((i) => i.name === "post.md");
    assert.ok(item);
    const out = await processItem(ctx, item);
    assert.equal(out.kind, "ingested", JSON.stringify(out));
    check(v.root);
  } finally { v.done(); }
}
const read = (root: string, rel: string): string => readFileSync(path.join(root, rel), "utf8");
const BREAD = { [L2]: hub("bread"), "30-resources/baking/bread/loaf.md": resource("loaf", { desc: "shaping a loaf" }) };

test("a capture filed in baking/bread updates bread.md and leaves baking.md alone", async () => {
  await file("baking/bread", BREAD, () => undefined, (root) => {
    assert.ok(read(root, L2).includes("- [[loaf]] — shaping a loaf\n- [[reading-ledgers]] — "));
    assert.equal(read(root, L1), BAKING);
  });
});

test("a capture filed in a folder that has lost its hub creates none", async () => {
  await file("baking/bread/loaf", BREAD, (root) => { rmSync(path.join(root, L2)); }, (root) => {
    assert.ok(existsSync(path.join(root, "30-resources/baking/bread/reading-ledgers.md")));
    assert.equal(existsSync(path.join(root, L2)), false);
    assert.equal(read(root, L1), BAKING);
  });
});

test("a capture that fits no branch touches no hub", async () => {
  await file("", BREAD, () => undefined, (root) => {
    assert.ok(existsSync(path.join(root, "30-resources/reading-ledgers.md")));
    assert.equal(read(root, L1), BAKING);
    assert.equal(read(root, L2), BREAD[L2]);
  });
});
