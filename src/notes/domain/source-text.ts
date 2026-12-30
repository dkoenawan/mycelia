// What a source's text says about itself: its links, and whether it is too short to
// stand alone (DES-008, D6). Fetching the links is adapters/fetch.ts.
import { parseFrontmatter, splitFrontmatter } from "./frontmatter.ts";

/** Fewer words than this and a source is thin. */
export const THIN_WORDS = 50;

const WORD = /\p{L}[\p{L}\p{N}'-]*|\p{N}+/gu;

export function countWords(text: string): number {
  return (text.match(WORD) ?? []).length;
}

const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+/g;

/** Every http(s) URL outside frontmatter, trailing punctuation trimmed, de-duplicated in first-seen order. */
export function extractUrls(text: string): string[] {
  const body = splitFrontmatter(text).body;
  const seen: string[] = [];
  for (const m of body.matchAll(URL_RE)) {
    let u = m[0];
    for (;;) {
      if (/[.,;:!?]$/.test(u)) u = u.slice(0, -1);
      else if (u.endsWith(")") && (u.match(/\(/g) ?? []).length < (u.match(/\)/g) ?? []).length) u = u.slice(0, -1);
      else break;
    }
    if (u.length > "https://".length && !seen.includes(u)) seen.push(u);
  }
  return seen;
}

/** Links the capture says to keep but not open (`keep_links` in its frontmatter): a video or reel has no text to read. */
export function keptUrls(text: string): string[] {
  const v = parseFrontmatter(splitFrontmatter(text).yaml).data?.["keep_links"];
  return Array.isArray(v) ? v.flatMap((u) => (typeof u === "string" ? extractUrls(u) : [])) : [];
}

/** Thin: at least one URL to open and fewer than 50 words once frontmatter and URLs are removed. */
export function isThin(text: string): boolean {
  const body = splitFrontmatter(text).body;
  const kept = keptUrls(text);
  return extractUrls(text).some((u) => !kept.includes(u)) && countWords(body.replace(URL_RE, " ")) < THIN_WORDS;
}
