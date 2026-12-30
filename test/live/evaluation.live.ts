// End-to-end evaluation (#55). Real provider; not part of `npm run check`.
//   npm run test:live -- --test-name-pattern=evaluation        (or: node --test test/live/evaluation.live.ts)
// Env: EVAL_MODEL (default claude-sonnet-5-5) the model for every call; EVAL_OUT=<file> where the raw results go (default: a temp file); EVAL_ONLY=<id,id> to run some captures;
// EVAL_QUESTIONS=<results file> to reuse its questions.
// Makes real model calls through the installed CLI, in throwaway vaults built from fictional fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ClaudeCodeProvider } from "../../src/notes/adapters/claude-code.ts";
import { resolveClaude } from "../../src/lib/claude-bin.ts";
import { CAPTURES, seedFiles } from "./eval/captures.ts";
import { runNewFormat } from "./eval/arms.ts";
import { Meter, answerFromNote, markAnswers, oldFormatNote, score, tokensOf, writeQuestions, type Mark, type Question, type Score, type Usage } from "./eval/harness.ts";

const bin = resolveClaude();

interface ArmResult { note: string; score: Score; marks: Mark[]; answers: string[]; generation: Usage; generationCalls: number }

test("evaluation: old summary format vs new notes, six fictional captures", { skip: !bin, timeout: 5_400_000 }, async () => {
  // EVAL_QUESTIONS=<an earlier results file> reuses its questions, so a rerun after a fix is judged on the same exam.
  const earlier = process.env["EVAL_QUESTIONS"] ? (JSON.parse(readFileSync(process.env["EVAL_QUESTIONS"], "utf8")) as { captures: { id: string; questions: Question[] }[] }).captures : [];
  const only = (process.env["EVAL_ONLY"] ?? "").split(",").filter(Boolean);
  const model = process.env["EVAL_MODEL"] ?? "claude-sonnet-5-5";
  const real = new ClaudeCodeProvider({ env: { ...process.env, ANTHROPIC_MODEL: model } });
  await real.preflight();
  const judge = new Meter(real, "judge");
  const targets = ["career", "cooking", "health"].map((slug) => ({ slug, description: slug === "career" ? "Work, skills and professional growth" : slug === "cooking" ? "Cooking and baking at home" : "Health and fitness" }));
  const results: unknown[] = [];

  for (const c of CAPTURES.filter((x) => only.length === 0 || only.includes(x.id))) {
    process.stderr.write(`\n== ${c.id}\n`);
    const questions = earlier.find((e) => e.id === c.id)?.questions ?? (await writeQuestions(judge, c)).questions;
    assert.equal(questions.length, 8, "the question writer must return 8 questions");

    const grade = async (note: string, gen: Meter): Promise<ArmResult> => {
      const { answers } = await answerFromNote(judge, note, questions);
      const { marks } = await markAnswers(judge, questions, answers);
      return { note, score: score(marks), marks, answers, generation: { ...gen.total }, generationCalls: gen.calls };
    };

    const oldMeter = new Meter(real, "old");
    const old = await oldFormatNote(oldMeter, c.text, targets);
    const oldRes = await grade(old.note, oldMeter);
    process.stderr.write(`old: ${oldRes.score.weighted.toFixed(3)} (strict ${oldRes.score.strict.toFixed(3)})\n`);

    const newMeter = new Meter(real, "new");
    const arm = await runNewFormat(newMeter, c);
    const newRes = arm.noteText ? await grade(arm.noteText, newMeter) : { note: "", score: score(questions.map(() => ({ verdict: "wrong" as const, reason: "no note was written" }))), marks: [], answers: [], generation: { ...newMeter.total }, generationCalls: newMeter.calls };
    process.stderr.write(`new: ${newRes.score.weighted.toFixed(3)} (strict ${newRes.score.strict.toFixed(3)}) files=${arm.files.join(",")} check=${String(arm.checkCode)}\n`);
    results.push({ id: c.id, title: c.title, expect: c.expect, questionsFrom: c.questionsFrom, questions: questions satisfies Question[], old: oldRes, new: newRes, arm: { exit: arm.exit, files: arm.files, outcome: { newNotes: arm.outcome.newNotes.map((n) => n.path), changed: arm.outcome.changedNotes.map((n) => n.path), alteredExisting: arm.outcome.alteredExisting, stray: arm.outcome.stray, leaked: arm.outcome.leaked }, checkCode: arm.checkCode, checkLines: arm.checkLines, seedCheckProblems: arm.seedCheckProblems, log: arm.log } });
  }

  const out = process.env["EVAL_OUT"] ?? path.join(mkdtempSync(path.join(os.tmpdir(), "mycelia-eval-")), "results.json");
  writeFileSync(out, `${JSON.stringify({ when: new Date().toISOString(), model, seedFiles: Object.keys(seedFiles()), judge: { calls: judge.calls, usage: judge.total, tokens: tokensOf(judge.total) }, captures: results }, null, 2)}\n`);
  process.stderr.write(`\nresults: ${out}\n`);
});
