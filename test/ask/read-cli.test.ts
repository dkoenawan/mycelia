import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { tempVault } from "../helpers/vault.ts";
import { run } from "../../src/know.ts";
import { dispatch, GROUPS } from "../../src/mycelia.ts";
import { corpusFiles } from "../notes/corpus.ts";
import { deps } from "../know/fixtures.ts";
import { FakeProvider, structured } from "../../src/notes/adapters/fake.ts";
import { canaryOf } from "../helpers/staged.ts";

async function call(root: string, args: string[]): Promise<{ code: number; text: string; err: string }> {
  const d = deps(root);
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

test("ask runs the reader call and prints the answer with the notes it cites", async () => {
  const v = tempVault(corpusFiles());
  const fake = new FakeProvider((req) => structured({ canary: canaryOf(req), answers: [{ id: "q", answer: "Steam the loaf for the first twenty minutes.", cites: [{ slug: "oven-steam", heading: "How to apply" }] }] }));
  const d = deps(v.root);
  d.provider = () => fake;
  assert.equal(await run(["ask", "how", "long", "to", "steam?"], d), 0);
  assert.match(d.stdout.join("\n"), /twenty minutes[\s\S]*- oven-steam \(How to apply\)/);
  assert.equal(fake.requests[0]?.stage, "read");
  assert.equal(fake.requests[0]?.access.kind, "vault");
  assert.equal(existsSync(path.join(v.root, ".state")), false);
  v.done();
});

test("ask: no question is a usage error; an answer citing a note that doesn't exist is refused", async () => {
  const v = tempVault(corpusFiles());
  assert.equal((await call(v.root, ["ask"])).code, 2);
  const d = deps(v.root);
  d.provider = () => new FakeProvider((req) => structured({ canary: canaryOf(req), answers: [{ id: "q", answer: "Made up.", cites: [{ slug: "no-such-note" }] }] }));
  assert.equal(await run(["ask", "anything"], d), 1);
  assert.match(d.stderr.join("\n"), /no-such-note/);
  v.done();
});

test("not found exits 1, empty find exits 2", async () => {
  const v = tempVault(corpusFiles());
  assert.equal((await call(v.root, ["open", "no-such-note"])).code, 1);
  assert.equal((await call(v.root, ["find"])).code, 2);
  v.done();
});
