// Wikilinks in a note's text (DES-006). Links inside code don't count.
export interface Wikilink {
  target: string;
  embed: boolean;
  raw: string;
}

const LINK = /(!?)\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Remove fenced code blocks and inline code spans, keeping line structure. */
export function stripCode(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const m = FENCE.exec(line);
    if (fence) {
      if (m?.[1] && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
      out.push("");
      continue;
    }
    if (m?.[1]) {
      fence = m[1];
      out.push("");
      continue;
    }
    out.push(line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, (s) => " ".repeat(s.length)));
  }
  return out.join("\n");
}

export function parseWikilinks(text: string): Wikilink[] {
  const links: Wikilink[] = [];
  for (const m of stripCode(text).matchAll(LINK)) {
    const target = (m[2] ?? "").trim();
    if (target) links.push({ target, embed: m[1] === "!", raw: m[0] });
  }
  return links;
}
