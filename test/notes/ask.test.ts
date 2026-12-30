// The reader call (#66): one "read" call answers questions about the vault; code
// caps each answer and checks every citation against the vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempVault } from "../helpers/vault.ts";
import { vaultFiles } from "../../src/notes/adapters/vault-files.ts";
import { canaryOf } from "../helpers/staged.ts";
import { FakeProvider, structured } from "../../src/notes/adapters/fake.ts";
import { AgentItemError, type AgentRequest } from "../../src/notes/application/ports.ts";
import { vaultAccessAt } from "../../src/notes/adapters/targets.ts";
import { ANSWER_MAX, askVault, renderAnswers } from "../../src/notes/application/ask.ts";
import { corpusFiles } from "./corpus.ts";

const QS = [{ id: "a", text: "How is a starter kept?" }, { id: "b", text: "What does steam do?" }];

function ask(reply: (req: AgentRequest) => unknown): { run: () => ReturnType<typeof askVault>; fake: FakeProvider; done: () => void } {
  const v = tempVault(corpusFiles());
  const fake = new FakeProvider((req) => structured(reply(req)));
  return { run: () => askVault(fake, vaultFiles(v.root), vaultAccessAt(v.root), QS), fake, done: () => { v.done(); } };
}

test("answers come back per question, cites resolved to the vault's slugs, in one read call with vault access", async () => {
  const t = ask((req) => ({ canary: canaryOf(req), answers: [
    { id: "b", answer: "It keeps the crust soft early.", cites: [{ slug: "Oven-Steam" }] },
    { id: "a", answer: "Feed it daily.", cites: [{ slug: "levain" }, { slug: "sourdough-starter", heading: "How to apply" }] },
  ] }));
  const r = await t.run();
  assert.deepEqual(r.answers.map((a) => a.id), ["a", "b"]);
  assert.deepEqual(r.answers[1]?.cites, [{ slug: "oven-steam" }]);
  assert.deepEqual(r.answers[0]?.cites.map((c) => c.slug), ["sourdough-starter", "sourdough-starter"]);
  assert.equal(t.fake.requests.length, 1);
  assert.equal(t.fake.requests[0]?.stage, "read");
  assert.equal(t.fake.requests[0]?.access.kind, "vault");
  assert.match(renderAnswers(QS, r.answers), /Q: How is a starter kept\?\nA: Feed it daily\.\n\(notes: sourdough-starter, sourdough-starter#How to apply\)/);
  t.done();
});

test("an answer over the cap is refused, whatever the reader read", async () => {
  const t = ask((req) => ({ canary: canaryOf(req), answers: QS.map((q) => ({ id: q.id, answer: "x".repeat(ANSWER_MAX + 1), cites: [] })) }));
  await assert.rejects(t.run(), (e: unknown) => e instanceof AgentItemError && /longer than 1200/.test(e.message));
  t.done();
});

test("a cite of a note that doesn't exist, a missing answer, or a wrong canary is refused", async () => {
  for (const reply of [
    (req: AgentRequest) => ({ canary: canaryOf(req), answers: QS.map((q) => ({ id: q.id, answer: "ok", cites: [{ slug: "invented-note" }] })) }),
    (req: AgentRequest) => ({ canary: canaryOf(req), answers: [{ id: "a", answer: "ok", cites: [] }] }),
    () => ({ canary: "0000000000000000", answers: QS.map((q) => ({ id: q.id, answer: "ok", cites: [] })) }),
  ]) {
    const t = ask(reply);
    await assert.rejects(t.run(), AgentItemError);
    t.done();
  }
});

test("notes in excluded folders can't be cited", async () => {
  const files = { ...corpusFiles(), "control/hidden-note.md": "---\nname: hidden-note\ndescription: x\ntype: resource\n---\nx\n" };
  const v = tempVault(files);
  const fake = new FakeProvider((req) => structured({ canary: canaryOf(req), answers: [{ id: "a", answer: "ok", cites: [{ slug: "hidden-note" }] }] }));
  await assert.rejects(askVault(fake, vaultFiles(v.root), vaultAccessAt(v.root), [QS[0] ?? { id: "a", text: "" }]), /hidden-note/);
  v.done();
});
