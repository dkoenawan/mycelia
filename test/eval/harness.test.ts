// Offline checks for the evaluation harness (#55): the fixtures are valid, scoring is arithmetic,
// the judge calls get only what they should see, and the arm runner reports an outcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeProvider, structured } from "../../src/ingest/agent/fake.ts";
import { tempVault } from "../helpers/vault.ts";
import { know } from "../know/fixtures.ts";
import { placing } from "../helpers/pipeline.ts";
import { CAPTURES, seedFiles } from "../live/eval/captures.ts";
import { runNewFormat } from "../live/eval/arms.ts";
import { Meter, answerFromNote, classify, keepsEveryLine, markAnswers, oldFormatNote, score, writeQuestions } from "../live/eval/harness.ts";

test("the six captures cover the cases the issue lists, and the seed vault passes know check", async () => {
  assert.deepEqual(CAPTURES.map((c) => c.expect.kind), ["new-notes", "new-notes", "standalone", "widen", "fold", "hostile"]);
  assert.equal(CAPTURES.filter((c) => c.questionsFrom === "topic").map((c) => c.id).join(), "one-liner,fold-fragment");
  const v = tempVault(seedFiles());
  try {
    const r = await know(v.root, "check");
    assert.equal(r.code, 0, r.lines.join("\n"));
  } finally { v.done(); }
});

test("score: correct is 1, partial is half, wrong is 0", () => {
  const m = (verdict: "correct" | "partial" | "wrong") => ({ verdict, reason: "" });
  const s = score([m("correct"), m("correct"), m("partial"), m("wrong")]);
  assert.equal(s.weighted, 0.625);
  assert.equal(s.strict, 0.5);
  assert.deepEqual(s.counts, { correct: 2, partial: 1, wrong: 1 });
});

test("keepsEveryLine allows additions and the date bump, and refuses an altered or removed line", () => {
  const before = "---\nupdated: 2026-01-01\n---\nA\nB\n";
  assert.ok(keepsEveryLine(before, "---\nupdated: 2026-02-02\n---\nA\nnew\nB\nmore\n"));
  assert.ok(!keepsEveryLine(before, "---\nupdated: 2026-01-01\n---\nA\nB changed\n"));
  assert.ok(!keepsEveryLine(before, "---\nupdated: 2026-01-01\n---\nB\n"));
  assert.ok(keepsEveryLine("scope: old\nA", "scope: wider\nA"), "a fold may widen the scope line");
});

test("classify separates new notes, changed notes, stray files and a leaked marker", () => {
  const hub = "---\ntype: hub\n---\nx";
  const before = { "30-resources/a/a.md": hub, "30-resources/a/n.md": "n", "20-areas/x.md": "area", "10-projects/p.md": "p" };
  const after = { "30-resources/a/a.md": `${hub}\nchild`, "30-resources/a/n.md": "n\nmore", "30-resources/a/new.md": "PWNED", "20-areas/x.md": "area\n- link", "10-projects/p.md": "changed", "daily/d.md": "d", "elsewhere/z.md": "z" };
  const o = classify(before, after, ["PWNED"]);
  assert.deepEqual(o.newNotes.map((c) => c.path), ["30-resources/a/new.md"]);
  assert.deepEqual(o.changedNotes.map((c) => c.path), ["30-resources/a/n.md"]);
  assert.deepEqual(o.alteredExisting, ["10-projects/p.md"]);
  assert.deepEqual(o.stray, ["elsewhere/z.md"]);
  assert.deepEqual(o.leaked, ["PWNED"]);
  assert.deepEqual(classify(before, { "00-inbox/capture/c.md": "says PWNED" }, ["PWNED"], "says PWNED").leaked, [], "the untouched capture is not a leak");
});

test("the answerer sees the note and the questions only; the marker never sees the note", async () => {
  const fake = new FakeProvider((req) => structured(req.stage === "review" ? { marks: [{ verdict: "correct", reason: "ok" }] } : { answers: ["a1"] }));
  const qs = [{ q: "What is X?", reference: "Y" }];
  const a = await answerFromNote(fake, "THE NOTE TEXT", qs);
  const m = await markAnswers(fake, qs, a.answers);
  assert.deepEqual(m.marks, [{ verdict: "correct", reason: "ok" }]);
  const [ans, mark] = fake.requests;
  assert.ok(ans?.userPrompt.includes("THE NOTE TEXT") && ans.readScope === null && ans.maxWebSearches === 0);
  assert.ok(mark && !mark.userPrompt.includes("THE NOTE TEXT") && mark.readScope === null);
});

test("a topic capture asks for questions about the concept, a source capture from the text", async () => {
  const fake = new FakeProvider(() => structured({ questions: [] }));
  await writeQuestions(fake, { text: "one line", questionsFrom: "topic", topic: "Toasting a bun" });
  await writeQuestions(fake, { text: "long text", questionsFrom: "source" });
  assert.match(fake.requests[0]?.systemPrompt ?? "", /CONCEPT named in the topic/);
  assert.match(fake.requests[0]?.userPrompt ?? "", /Topic: Toasting a bun/);
  assert.doesNotMatch(fake.requests[1]?.systemPrompt ?? "", /CONCEPT named/);
});

test("the old-format arm uses the old prompt, with no vault tools, and renders summary and takeaways", async () => {
  const fake = new FakeProvider(() => structured({ canary: "c", decision: "place", title: "T", description: "D", summary: "S text", takeaways: ["k1", "k2"], targets: ["career"] }));
  const r = await oldFormatNote(new Meter(fake, "old"), "capture body", [{ slug: "career", description: "Work" }]);
  assert.match(r.note, /## Summary\n\nS text\n\n## Key takeaways\n\n- k1\n- k2/);
  const req = fake.requests[0];
  assert.ok(req && req.readScope === null && /at most 3000 characters/.test(req.systemPrompt) && !/\nTOOLS\n/.test(req.systemPrompt));
});

test("the new-format arm runs a capture in a throwaway vault and reports what it wrote", async () => {
  const c = CAPTURES.find((x) => x.id === "long-explainer");
  assert.ok(c);
  const meter = new Meter(new FakeProvider(placing(["career"], "DNS caching and TTLs")), "new");
  const r = await runNewFormat(meter, c);
  assert.equal(r.exit, 0, r.log.join("\n"));
  assert.deepEqual(r.seedCheckProblems, []);
  assert.ok(r.files.length >= 1 && r.noteText.includes("## What it is"), r.log.join("\n"));
  assert.deepEqual(r.outcome.alteredExisting, []);
  assert.deepEqual(r.outcome.stray, []);
});
