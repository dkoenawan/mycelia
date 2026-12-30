// The note-format reference's examples are real: they pass `know check`, and the
// hub is exactly what `know hubs` generates (#50).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../../src/lib/paths.ts";
import { note, tempVault } from "../helpers/vault.ts";
import { hub, know } from "../helpers/know.ts";

const doc = readFileSync(path.join(REPO_ROOT, "docs/reference/note-format.md"), "utf8");
const blocks = [...doc.matchAll(/````markdown\n([\s\S]*?)\n````/g)].map((m) => `${m[1] ?? ""}\n`);

const [explanation = "", howTo = "", hubBlock = ""] = blocks;
const NOTES = { "30-resources/baking/sourdough-starter.md": explanation, "30-resources/baking/feeding-a-sourdough-starter.md": howTo, "30-resources/baking/baking.md": hubBlock };

test("the reference holds two example notes of different types and one hub", () => {
  assert.equal(blocks.length, 3);
  assert.match(explanation, /kind: explanation/);
  assert.match(howTo, /kind: how-to/);
  assert.match(hubBlock, /type: hub/);
});

test("the example notes and hub pass `know check` apart from links to notes the example doesn't ship", async () => {
  const v = tempVault({ ...NOTES, "20-areas/cooking.md": note("cooking", "Food at home"), "30-resources/flour/flour.md": hub("flour", "", undefined, "cooking"),
    "30-resources/flour/flour-basics.md": "---\nname: flour-basics\ndescription: z\ntype: resource\nkind: reference\ncreated: 2026-12-01\nupdated: 2026-12-01\nscope: y\nparent: \"[[flour]]\"\n---\n\n## Facts\n\nz\n\n## Sources\n\nz\n" });
  try {
    const r = await know(v.root, "check");
    assert.deepEqual(r.lines, ["know check: 5 resource notes, 0 problems"]);
  } finally { v.done(); }
});

test("`know hubs` leaves the example hub's bytes unchanged", async () => {
  const v = tempVault(NOTES);
  try {
    await know(v.root, "hubs");
    assert.equal(readFileSync(path.join(v.root, "30-resources/baking/baking.md"), "utf8"), hubBlock);
  } finally { v.done(); }
});
