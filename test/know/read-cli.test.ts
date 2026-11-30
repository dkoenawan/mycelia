import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { tempVault } from "../helpers/vault.ts";
import { run } from "../../src/know/cli.ts";
import { dispatch, GROUPS } from "../../src/mycelia.ts";
import { corpusFiles } from "./corpus.ts";
import { deps } from "./fixtures.ts";

async function call(root: string, args: string[], session?: string): Promise<{ code: number; text: string; err: string }> {
  const d = deps(root);
  if (session !== undefined) d.session = session;
  const code = await run(args, d);
  return { code, text: d.stdout.join("\n"), err: d.stderr.join("\n") };
}

test("the reader commands run under the mycelia dispatcher's know group", async () => {
  const v = tempVault(corpusFiles());
  const d = deps(v.root);
  const groups = { know: { summary: "", load: () => Promise.resolve({ run: (a: string[]) => run(a, d) }) } };
  assert.equal(await dispatch(["know", "find", "levain"], groups), 0);
  assert.match(d.stdout.join("\n"), /sourdough-starter/);
  assert.match(GROUPS["know"]?.summary ?? "", /know/);
  v.done();
});

test("a --session keeps the budget across calls: re-opening says already opened, five opens end it, the miss is logged", async () => {
  const v = tempVault(corpusFiles());
  assert.equal((await call(v.root, ["open", "oven-steam", "--session", "s1"])).code, 0);
  assert.match((await call(v.root, ["open", "oven-steam", "--session", "s1"])).text, /already opened/);
  for (const s of ["loaf-shaping", "bread-scoring", "pie-crust", "composting"]) await call(v.root, ["open", s, "--session=s1"]);
  const refused = await call(v.root, ["find", "tomato", "--session", "s1"]);
  assert.equal(refused.code, 1);
  assert.match(refused.text, /state what is missing/i);
  const log = readFileSync(path.join(v.root, ".state", "know", "misses.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, string>);
  assert.equal(log.length, 1);
  assert.deepEqual([log[0]?.["session"], log[0]?.["command"], log[0]?.["arg"]], ["s1", "find", "tomato"]);
  // a different session is unaffected
  assert.equal((await call(v.root, ["find", "tomato", "--session", "s2"])).code, 0);
  v.done();
});

test("without a session each call starts fresh and writes no state", async () => {
  const v = tempVault(corpusFiles());
  await call(v.root, ["open", "oven-steam"]);
  assert.doesNotMatch((await call(v.root, ["open", "oven-steam"])).text, /already opened/);
  assert.equal(existsSync(path.join(v.root, ".state")), false);
  v.done();
});

test("a bad session id is a usage error and cannot leave .state/know", async () => {
  const v = tempVault(corpusFiles());
  for (const id of ["../x", "a/b", "", ".hidden", "x".repeat(65)]) {
    const r = await call(v.root, ["find", "tomato", "--session", id]);
    assert.equal(r.code, 2, id);
  }
  assert.equal((await call(v.root, ["find", "x", "--session"])).code, 2);
  v.done();
});

test("not found exits 1, empty find exits 2", async () => {
  const v = tempVault(corpusFiles());
  assert.equal((await call(v.root, ["open", "no-such-note"])).code, 1);
  assert.equal((await call(v.root, ["find"])).code, 2);
  v.done();
});
