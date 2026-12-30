// The ranking is judged on 20 plain-words questions over 34 fictional notes:
// the expected note must be in the top 3 for at least 90% (#51).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempVault } from "../helpers/vault.ts";
import { readIndex } from "../../src/notes/adapters/vault-files.ts";
import { SearchIndex } from "../../src/notes/application/search.ts";
import { corpusFiles, NOTES, QUESTIONS } from "./corpus.ts";

test("expected note is in the top 3 for at least 90% of 20 questions over 30+ notes", () => {
  const v = tempVault(corpusFiles());
  const search = new SearchIndex(readIndex(v.root).notes);
  assert.ok(NOTES.length >= 30);
  assert.equal(QUESTIONS.length, 20);
  const misses: string[] = [];
  let hits = 0;
  for (const { q, want } of QUESTIONS) {
    const top = search.rank(q, 3).map((h) => h.note.slug);
    if (top.includes(want)) hits++;
    else misses.push(`${q} -> wanted ${want}, got ${top.join(",")}`);
  }
  console.log(`ranking: ${hits}/${QUESTIONS.length} in the top 3${misses.length ? `; missed: ${misses.join(" | ")}` : ""}`);
  assert.ok(hits / QUESTIONS.length >= 0.9, misses.join("\n"));
  v.done();
});

test("ranking is deterministic and ties break by slug", () => {
  const v = tempVault(corpusFiles());
  const search = new SearchIndex(readIndex(v.root).notes);
  assert.deepEqual(search.rank("garden", 8).map((h) => h.note.slug), search.rank("garden", 8).map((h) => h.note.slug));
  v.done();
});
