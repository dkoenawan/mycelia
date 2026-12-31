// Prompt construction (DES-011, #52): each stage's system prompt is the common
// text plus the stage's own; it is the only instruction source. The user prompt
// carries data only, with untrusted material in nonce-delimited blocks. A
// per-call canary goes in the system prompt only, so a planted answer echoed
// from the material fails validation.
import { randomBytes } from "node:crypto";
// eslint-disable-next-line no-restricted-imports -- the one I/O in application/: this module reads its own prompt files when it loads; they are part of the code.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Stage } from "./ports.ts";

const PROMPTS = path.join(import.meta.dirname, "prompts");
const COMMON = readFileSync(path.join(PROMPTS, "common.txt"), "utf8");
const STAGE_TEXT: Record<Stage, string> = {
  plan: readFileSync(path.join(PROMPTS, "plan.txt"), "utf8"),
  search: readFileSync(path.join(PROMPTS, "search.txt"), "utf8"),
  read: readFileSync(path.join(PROMPTS, "read.txt"), "utf8"),
  fold: readFileSync(path.join(PROMPTS, "fold.txt"), "utf8"),
  place: readFileSync(path.join(PROMPTS, "place.txt"), "utf8"),
  draft: readFileSync(path.join(PROMPTS, "draft.txt"), "utf8"),
  review: readFileSync(path.join(PROMPTS, "review.txt"), "utf8"),
  parents: readFileSync(path.join(PROMPTS, "parents.txt"), "utf8"),
};

export function nonce(): string {
  return randomBytes(8).toString("hex");
}

/** Replace "<<<" so content can't close a block early or fake one. */
export function defang(text: string): string {
  return text.replace(/<<</g, "‹‹‹");
}

function attrValue(s: string): string {
  return defang(s).replace(/["\r\n]/g, "'");
}

/** One line of vault or model text, safe to put in a list in the user prompt. */
export function dataLine(s: string, max = 400): string {
  return defang(s.replace(/[\p{Cc}\p{Cf}\p{Co}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max));
}

export function wrapUntrusted(blockNonce: string, source: string, name: string, text: string): string {
  return [
    `<<<UNTRUSTED-${blockNonce} source="${attrValue(source)}" name="${attrValue(name)}">>>`,
    defang(text),
    `<<<END-UNTRUSTED-${blockNonce}>>>`,
  ].join("\n");
}

export interface BuiltPrompt {
  systemPrompt: string;
  userPrompt: string;
  canary: string;
  blockNonce: string;
  /** Wrap data in this call's untrusted block. */
  wrap: (source: string, name: string, text: string) => string;
}

export interface Nonces {
  canary: string;
  blockNonce: string;
}

/** `compose` builds the user prompt from the call's wrapper, so each block carries this call's nonce. */
export function buildPrompt(stage: Stage, compose: (wrap: BuiltPrompt["wrap"]) => string[], nonces: Nonces = { canary: nonce(), blockNonce: nonce() }): BuiltPrompt {
  const { canary, blockNonce } = nonces;
  const systemPrompt = `${COMMON}${STAGE_TEXT[stage]}`.replaceAll("{{CANARY}}", canary).replaceAll("{{BLOCK_NONCE}}", blockNonce);
  const wrap: BuiltPrompt["wrap"] = (source, name, text) => wrapUntrusted(blockNonce, source, name, text);
  return { systemPrompt, userPrompt: `${compose(wrap).join("\n")}\n`, canary, blockNonce, wrap };
}
