// A capture (#95): something worth keeping, whichever channel it came through.
// Pure. The channel is only a label on it: no rule here or in application/ may
// depend on which one it is.
import { createHash } from "node:crypto";

export interface CaptureLink {
  url: string;
  /** False: keep the link in the note, but don't open it for text (a video, a reel). */
  open: boolean;
}

export interface NewCapture {
  /** Which channel it came through, as a kebab-case label. */
  channel: string;
  /** The channel's own ID for it, or null. The same ID is always the same capture. */
  sourceId: string | null;
  title: string;
  /** Markdown. */
  body: string;
  links: readonly CaptureLink[];
  /** The area or project it belongs to, as the channel gave it, or null. */
  areaOrProject: string | null;
  /** ISO 8601. */
  capturedAt: string;
}

/** What may change when a capture is revised. Its identity, channel and time stay. */
export type CaptureText = Pick<NewCapture, "title" | "body" | "links" | "areaOrProject">;

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A kebab-case slug of `text`, or "" if nothing usable is left. */
export function slugify(text: string, max = 48): string {
  const s = text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s.slice(0, max).replace(/-+$/g, "");
}

/** The area or project as a note slug, or null when it can't be one. */
export function targetSlug(hint: string | null): string | null {
  const s = hint?.trim().toLowerCase() ?? "";
  return SLUG.test(s) ? s : null;
}

/** Why this can't be a capture, or null. */
export function refusal(c: NewCapture): string | null {
  if (!SLUG.test(c.channel)) return `the channel must be a short lower-case name with hyphens, not ${JSON.stringify(c.channel)}`;
  if (c.sourceId !== null && idKey(c.sourceId) === "") return "the ID has no letters or digits";
  return textRefusal(c);
}

export function textRefusal(c: CaptureText): string | null {
  if (c.title.trim() === "" && c.body.trim() === "" && c.links.length === 0) return "there is nothing to save: give a title, some text or a link";
  const bad = c.links.find((l) => !/^https?:\/\/[^\s<>"`]+$/.test(l.url));
  return bad ? `not a web address: ${bad.url}` : null;
}

const ESCAPES: Readonly<Record<string, string>> = { "(": "%28", ")": "%29", "[": "%5B", "]": "%5D", "'": "%27" };

/** The address with the characters that end a link in Markdown escaped, so it is read back whole. */
function address(l: CaptureLink): string {
  return l.url.replace(/[()[\]']/g, (c) => ESCAPES[c] ?? c);
}

/** IDs at least this long are taken to be unique across channels, and stay readable in the name. */
const LONG_ID = 20;

function idKey(id: string): string {
  return id.replace(/[^0-9a-zA-Z]/g, "").toLowerCase();
}

/**
 * What makes two saves the same capture: the channel's own ID when it has one, else the content.
 * It carries the whole ID, because some channels hand out IDs that share their first digits.
 */
export function captureKey(c: NewCapture): string {
  if (c.sourceId !== null) {
    const k = idKey(c.sourceId);
    // A short ID such as 78 is hashed with its channel, or it could match the end of another capture's name.
    return k.length >= LONG_ID ? k : createHash("sha256").update(JSON.stringify([c.channel, c.sourceId])).digest("hex").slice(0, 12);
  }
  const content = [c.title.trim(), c.body.trim(), c.links.map((l) => [l.url, l.open]), targetSlug(c.areaOrProject)];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 12);
}

/** The capture's ID. It is also its filename, without `.md`. */
export function captureId(c: NewCapture): string {
  return `${c.channel}-${slugify(c.title) || "capture"}-${captureKey(c)}`;
}

/** True when `id` names this capture, even if its title has changed since it was saved. */
export function sameCapture(id: string, c: NewCapture): boolean {
  return id.startsWith(`${c.channel}-`) && id.endsWith(`-${captureKey(c)}`);
}

function renderText(t: CaptureText, target: string | null): string {
  const parts = [`# ${t.title.replace(/\s+/g, " ").trim() || "Untitled capture"}`];
  if (t.body.trim()) parts.push(t.body.trim());
  for (const l of t.links) parts.push(`URL: ${address(l)}`);
  if (target !== null) parts.push(`Area or project: [[${target}]]`);
  return `${parts.join("\n\n")}\n`;
}

function renderHead(identity: readonly string[], links: readonly CaptureLink[]): string {
  const kept = links.filter((l) => !l.open).map(address);
  return ["---", ...identity, ...(kept.length > 0 ? [`keep_links: ${JSON.stringify(kept)}`] : []), "---"].join("\n");
}

/** The capture as a file. `target` is the area or project note it links, once known to exist. */
export function renderCapture(c: NewCapture, target: string | null): string {
  const identity = [`source: ${c.channel}`, ...(c.sourceId === null ? [] : [`source_id: ${JSON.stringify(c.sourceId)}`]), `captured: ${JSON.stringify(c.capturedAt)}`];
  return `${renderHead(identity, c.links)}\n\n${renderText(c, target)}`;
}

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** The file with new text, keeping the lines that say where and when it was captured. */
export function reviseCapture(current: string, t: CaptureText, target: string | null): string {
  const identity = (HEAD.exec(current)?.[1] ?? "").split(/\r?\n/).filter((l) => /^(source|source_id|captured)\s*:/.test(l));
  if (identity.length === 0) return `${t.links.some((l) => !l.open) ? `${renderHead([], t.links)}\n\n` : ""}${renderText(t, target)}`;
  return `${renderHead(identity, t.links)}\n\n${renderText(t, target)}`;
}

/** The title a capture shows: its first heading, else its ID. */
export function titleOf(text: string, id: string): string {
  return /^# +(.+?)\s*$/m.exec(text.replace(HEAD, ""))?.[1] ?? id;
}
