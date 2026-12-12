// Privacy guard (DES-016, REQ-040, REQ-041): the connector's committed files,
// the README and docs/ (except docs/sessions/, see below) carry no keys, workspace or page IDs, absolute home paths,
// or masculine pronouns for the operator. This repository is public.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../../../src/lib/paths.ts";

/** The requirements' own fictional key (REQ-004, REQ-008, REQ-025), used by tests. */
const ALLOWED = new Set([
  "secret_TESTKEY0000",
  // A public third-party docs URL in a research note: the UUID is a page slug, not ours.
  "c5e5adde-5459-409b-b34d-a0d75cbb1052",
]);

export const PATTERNS: { name: string; re: RegExp }[] = [
  { name: "UUID-shaped ID", re: /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi },
  { name: "Notion key prefix", re: new RegExp("\\b(?:secret|ntn)_[A-Za-z0-9]+", "g") },
  { name: "absolute home path", re: new RegExp("(?<![A-Za-z0-9._-])(?:\\/home\\/|\\/Users\\/|[A-Z]:\\\\Users\\\\)[A-Za-z0-9._-]+", "g") },
  // Written as h[e] etc. so this file doesn't match itself.
  { name: "masculine pronoun", re: new RegExp("\\b(?:h[e]|h[i]s|h[i]m)\\b", "gi") },
];

export function findings(text: string): string[] {
  const out: string[] = [];
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.re)) if (!ALLOWED.has(m[0])) out.push(`${p.name}: ${m[0]}`);
  }
  return out;
}

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

/**
 * docs/sessions/ holds the historical requirement records, which quote the
 * pronoun rule and its patterns as text, so it is excluded. Everything else
 * under docs/ (Diataxis pages, ADRs, trails, research) is scanned.
 */
const SESSIONS_DIR = path.join(REPO_ROOT, "docs", "sessions") + path.sep;

test("integration/, docs/ and the README hold no private values (REQ-040, REQ-041)", () => {
  const scanned = [
    ...files(path.join(REPO_ROOT, "integration")),
    ...files(path.join(REPO_ROOT, "docs")).filter((f) => !f.startsWith(SESSIONS_DIR)),
    path.join(REPO_ROOT, "README.md"),
  ];
  assert.ok(scanned.some((f) => f.includes(`${path.sep}docs${path.sep}adr${path.sep}`)), "docs/adr is scanned");
  const problems = scanned.flatMap((f) => findings(readFileSync(f, "utf8")).map((x) => `${path.relative(REPO_ROOT, f)}: ${x}`));
  assert.deepEqual(problems, []);
});

test("the scan catches planted strings", () => {
  const planted = [
    ["0123abcd", "0123", "4567", "89ab", "0123456789ab"].join("-"),
    ["ntn", "abcdefGHIJ1234"].join("_"),
    ["", "home", "someone", "notes"].join("/"),
    "The operator said " + ["h", "e"].join("") + " would.",
  ];
  for (const p of planted) assert.equal(findings(p).length, 1, p);
  assert.deepEqual(findings("secret_TESTKEY0000 the theme"), []);
  assert.deepEqual(findings("unix/home/relative/windows paths"), []);
});
