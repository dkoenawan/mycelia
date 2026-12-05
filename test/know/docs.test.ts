// The note-format reference's examples are real: they pass `know check`, and the
// hub is exactly what `know hubs` generates (#50).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../../src/lib/paths.ts";
import { tempVault } from "../helpers/vault.ts";
import { know } from "./fixtures.ts";

const doc = readFileSync(path.join(REPO_ROOT, "docs/reference/note-format.md"), "utf8");
const blocks = [...doc.matchAll(/````markdown\n([\s\S]*?)\n````/g)].map((m) => `${m[1] ?? ""}\n`);

test("the reference holds one example note and one hub", () => {
  assert.equal(blocks.length, 2);
  assert.match(blocks[0] ?? "", /type: resource/);
  assert.match(blocks[1] ?? "", /type: hub/);
});

test("the example note and hub pass `know check` apart from links to notes the example doesn't ship", async () => {
  const v = tempVault({ "30-resources/baking/sourdough-starter.md": blocks[0] ?? "", "30-resources/baking/baking.md": blocks[1] ?? "",
    "30-resources/baking/loaf-shaping.md": "---\nname: loaf-shaping\ndescription: x\ntype: reference\ncreated: 2026-12-01\nupdated: 2026-12-01\nscope: y\n---\n",
    "30-resources/flour/flour-basics.md": "---\nname: flour-basics\ndescription: z\ntype: reference\ncreated: 2026-12-01\nupdated: 2026-12-01\nscope: y\n---\n" });
  try {
    const r = await know(v.root, "check");
    assert.deepEqual(r.lines, ["know check: 4 resource notes, 0 problems"]);
  } finally { v.done(); }
});

test("`know hubs` leaves the example hub's bytes unchanged", async () => {
  const v = tempVault({ "30-resources/baking/sourdough-starter.md": blocks[0] ?? "", "30-resources/baking/baking.md": blocks[1] ?? "" });
  try {
    await know(v.root, "hubs");
    assert.equal(readFileSync(path.join(v.root, "30-resources/baking/baking.md"), "utf8"), blocks[1]);
  } finally { v.done(); }
});
