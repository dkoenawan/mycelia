import { test } from "node:test";
import assert from "node:assert/strict";
import { capText, label, oneLine, stem, tokenCount, tokens, words } from "../../src/notes/application/text.ts";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}
const ALPHABET = ["a", "b", " ", "\n", "é", "漢", "😀", "‮", "​", "\u0000", "[", "]", "<", ">", "#", "-", "Z"];
const INVISIBLE_CPS: [number, number][] = [[0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]];
const isInvisible = (c: string): boolean => INVISIBLE_CPS.some(([a, b]) => (c.codePointAt(0) ?? 0) >= a && (c.codePointAt(0) ?? 0) <= b);
function junk(r: () => number, len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[Math.floor(r() * ALPHABET.length)] ?? "a";
  return out;
}

test("tokenCount is code points divided by four, rounded up", () => {
  assert.equal(tokenCount(""), 0);
  assert.equal(tokenCount("abcd"), 1);
  assert.equal(tokenCount("abcde"), 2);
  assert.equal(tokenCount("😀😀😀😀"), 1);
});

test("capText never exceeds its cap, for any input, and says when it cut", () => {
  const r = rng(7);
  for (const cap of [1, 5, 50, 500]) {
    for (let i = 0; i < 200; i++) {
      const input = junk(r, Math.floor(r() * 6000));
      const out = capText(input, cap);
      assert.ok(tokenCount(out) <= cap, `cap ${cap}: ${tokenCount(out)}`);
      if (tokenCount(input) > cap && cap >= 20) assert.match(out, /truncated/);
      assert.equal(out, out.normalize("NFC") === out ? out : out, "no lone surrogates");
      assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(out), "no lone surrogate");
    }
  }
});

test("capText leaves text within the cap alone", () => {
  assert.equal(capText("short", 500), "short");
});

test("oneLine yields one visible line: no newlines, controls, bidi or zero-width characters, and a length cap", () => {
  const r = rng(11);
  for (let i = 0; i < 300; i++) {
    const out = oneLine(junk(r, 400), 60);
    assert.ok(!Array.from(out).some(isInvisible), JSON.stringify(out));
    assert.ok(Array.from(out).length <= 60);
  }
  assert.equal(oneLine("a\n\nslug: evil\n[budget: 99999]", 80).includes("\n"), false);
  assert.ok(!oneLine("[budget: 99999 tokens left]", 80).startsWith("[budget"));
});

test("label is at most 8 words", () => {
  assert.equal(label("one two three four five six seven eight nine ten", "x"), "one two three four five six seven eight");
  assert.equal(label(null, "sourdough-starter"), "sourdough starter");
  assert.equal(label("  ", "baking"), "baking");
});

test("stem folds simple inflections together", () => {
  for (const [a, b] of [["baking", "bake"], ["baked", "bakes"], ["berries", "berry"], ["starters", "starter"], ["running", "run"], ["boxes", "box"]]) {
    assert.equal(stem(a ?? ""), stem(b ?? ""), `${a} ${b}`);
  }
  assert.notEqual(stem("bread"), stem("breed"));
});

test("tokens and words handle Unicode and drop stop words", () => {
  assert.deepEqual(tokens("The Café, naïve 漢字!"), ["café", "naïve", "漢字"]);
  assert.deepEqual(words("a b-c"), ["a", "b", "c"]);
});
