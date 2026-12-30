// Text helpers for the bounded reader (#51): the token estimate, the cap that
// applies to final text, and sanitising of anything that came from a note.
// Tokens are characters / 4; characters are Unicode code points.

/** Code point ranges that are invisible or control text: C0/C1 controls, soft hyphen, bidi marks, zero-width and joiner characters, line separators, variation selectors, BOM, filler characters. */
const INVISIBLE_RANGES: [number, number][] = [
  [0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e, 0x180e], [0x200b, 0x200f],
  [0x2028, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffb],
];
const classOf = (ranges: [number, number][]): RegExp =>
  new RegExp(`[${ranges.map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join("")}]`, "gu");
const INVISIBLE = classOf(INVISIBLE_RANGES);
/** The same, but tab and newline survive. */
const INVISIBLE_KEEP_NL = classOf([[0x00, 0x08], [0x0b, 0x1f], ...INVISIBLE_RANGES.slice(1)]);

export const TRUNCATION = (cap: number): string => `[truncated: reply capped at ${cap.toLocaleString("en-US")} tokens]`;

const chars = (s: string): string[] => Array.from(s);

export function tokenCount(s: string): number {
  return Math.ceil((s.length > 0 ? chars(s).length : 0) / 4);
}

/** Cut `text` so that its token count is at most `cap`, ending with a visible notice when it was cut. */
export function capText(text: string, cap: number): string {
  const limit = cap * 4;
  if (text.length <= limit || chars(text).length <= limit) return text;
  const notice = `\n${TRUNCATION(cap)}`;
  const nl = chars(notice).length;
  if (nl >= limit) return chars(text).slice(0, limit).join("");
  return chars(text).slice(0, limit - nl).join("").trimEnd() + notice;
}

/**
 * Neutralise a line that would be read as the reader's own furniture
 * (`[budget: …]`, `[truncated: …]`) so note text can't forge it.
 */
function defang(line: string): string {
  return /^\s*\[(budget|truncated)\b/i.test(line) ? `\\${line.trimStart()}` : line;
}

/** One visible line from untrusted text: no newlines or invisible characters, collapsed spaces, at most `max` characters. */
export function oneLine(raw: unknown, max: number): string {
  const s = typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "";
  const flat = s.normalize("NFKC").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  const cut = chars(flat);
  const out = cut.length > max ? `${cut.slice(0, Math.max(0, max - 1)).join("").trimEnd()}…` : flat;
  return defang(out);
}

/** Multi-line untrusted text (a note body): invisible characters removed, line breaks kept, forged furniture neutralised. */
export function sanitiseBlock(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(INVISIBLE_KEEP_NL, "").split("\n").map(defang).join("\n");
}

/** A label of at most 8 words: the description's first words, else the folder name made readable. */
export function label(description: unknown, fallbackName: string): string {
  const d = oneLine(description, 200);
  const base = d === "" ? fallbackName.replace(/[-_]+/g, " ") : d;
  return oneLine(base.split(/\s+/).filter(Boolean).slice(0, 8).join(" "), 80);
}

const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "is", "it", "my", "i", "do", "does", "how", "what", "why", "when", "which", "with", "at", "by", "from", "as", "be", "that", "this", "are", "can", "me", "so", "if", "into", "out", "about", "you", "your"]);

/** Lowercased letter and digit runs, in any script. */
export function words(s: string): string[] {
  return s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Words without stop words. */
export function tokens(s: string): string[] {
  return words(s).filter((w) => !STOP.has(w));
}

/** Simple stemming: plural, -ing, -ed, -ly, a final e, a doubled final consonant. Applied to both sides of a match. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 3 || !/^[a-z]+$/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (/(x|ch|sh|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 5 && w.endsWith("ly")) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  if (w.length > 3 && /([^aeiou])\1$/.test(w) && !/(ss|ll|ff|zz)$/.test(w)) w = w.slice(0, -1);
  return w;
}
