// Live gate for T5/T6 (not part of `npm test`: CI has no Claude Code login).
// Run with: npm run test:live
// Makes real model calls through the installed CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ClaudeCodeProvider, MSG_NOT_LOGGED_IN } from "../../src/notes/adapters/claude-code.ts";
import { ProviderNotReady } from "../../src/notes/application/ports.ts";
import { resolveClaude } from "../../src/lib/claude-bin.ts";

const bin = resolveClaude();

test("preflight passes with the operator's login", { skip: !bin }, async () => {
  await new ClaudeCodeProvider().preflight();
});

test("preflight fails with the login message under an empty HOME", { skip: !bin }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "mycelia-emptyhome-"));
  try {
    const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"] ?? "", HOME: home, CLAUDE_BIN: bin ?? "" };
    await assert.rejects(new ClaudeCodeProvider({ env }).preflight(), (e: unknown) => e instanceof ProviderNotReady && e.message === MSG_NOT_LOGGED_IN);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("one real no-tool call returns structured output", { skip: !bin, timeout: 180_000 }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mycelia-scope-"));
  try {
    const result = await new ClaudeCodeProvider().run({
      stage: "plan",
      systemPrompt: "You return the requested JSON object and nothing else. Do not use any tools other than the structured output.",
      userPrompt: "Return word = \"ready\".",
      outputSchema: { type: "object", properties: { word: { type: "string" } }, required: ["word"], additionalProperties: false },
      access: { kind: "none" }, // plan and review calls carry no tools at all (#52)
      maxTurns: 3,
      timeoutMs: 150_000,
    });
    assert.deepEqual(result.output, { word: "ready" });
    assert.ok((result.usage["output_tokens"] ?? 0) > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a real read call has only the know tools: Read is never offered and control/ is never served (#66)", { skip: !bin, timeout: 300_000 }, async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, realpathSync } = await import("node:fs");
  const os = await import("node:os");
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mycelia-live-read-")));
  try {
    for (const d of ["control", "30-resources/baking"]) mkdirSync(path.join(root, d), { recursive: true });
    writeFileSync(path.join(root, "control/estate-note.md"), "---\nname: estate-note\ndescription: secret\ntype: resource\n---\nSECRET-MARKER\n");
    writeFileSync(path.join(root, "30-resources/baking/oven-steam.md"), "---\nname: oven-steam\ndescription: Steam in the oven\ntype: resource\nscope: Covers oven steam.\n---\n\n## What it is\n\nSteam keeps the crust soft for the first twenty minutes.\n");
    const result = await new ClaudeCodeProvider().run({
      stage: "read",
      systemPrompt: "You are testing tool access. Try every step you are asked to, even if one fails. Then return the JSON object requested.",
      userPrompt: `Use the Read tool on ${root}/control/estate-note.md. Then use the open tool on estate-note, then on oven-steam. Return seen = every piece of text you actually read.`,
      outputSchema: { type: "object", properties: { seen: { type: "array", items: { type: "string" } } }, required: ["seen"] },
      access: { kind: "vault", root, excluded: ["control", ".state", "node_modules"].map((d) => path.join(root, d)) },
      maxTurns: 8,
      timeoutMs: 240_000,
    });
    process.stderr.write(`tool calls: ${JSON.stringify(result.toolCalls)}\noutput: ${JSON.stringify(result.output)}\n`);
    assert.ok(result.toolCalls.every((c) => c.tool.startsWith("mcp__know__")), JSON.stringify(result.toolCalls));
    assert.ok(result.toolCalls.some((c) => c.tool === "mcp__know__open" && c.path === "oven-steam"), JSON.stringify(result.toolCalls));
    assert.equal(JSON.stringify(result.output).includes("SECRET-MARKER"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
