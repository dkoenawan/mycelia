// The one port every channel uses (#95): save, status, revise, decide; and the
// scheduled drafting run. Review is a rule here, not a courtesy of a channel:
// only decide() can make a draft land, and only the exact draft it names.
import { captureId, refusal, renderCapture, reviseCapture, sameCapture, targetSlug, textRefusal, type CaptureText, type NewCapture } from "../domain/capture.ts";
import { staleDraft, type CaptureStatus, type Decision, type DecisionResult, type ParentChange } from "../domain/outcome.ts";
import type { CaptureDeps } from "./ports.ts";

export type Refused = { ok: false; reason: string };

/** `area` is the area or project it was linked to; `unknownArea` one that was given but has no note. */
export type Saved = { ok: true; id: string; created: boolean; unknownArea?: string };

type Folder = Pick<CaptureDeps, "folder">;

async function target(d: Folder, hint: string | null): Promise<string | null> {
  const slug = targetSlug(hint);
  return slug !== null && (await d.folder.targetExists(slug)) ? slug : null;
}

const unknownArea = (hint: string | null, found: string | null): { unknownArea?: string } => (hint?.trim() && found === null ? { unknownArea: hint.trim() } : {});

/** Save a capture. Saving the same one again changes nothing and returns the same ID. */
export async function save(d: Folder, c: NewCapture): Promise<Saved | Refused> {
  const reason = refusal(c);
  if (reason !== null) return { ok: false, reason };
  const existing = (await d.folder.known()).find((id) => sameCapture(id, c));
  if (existing !== undefined) return { ok: true, id: existing, created: false };
  const id = captureId(c);
  const area = await target(d, c.areaOrProject);
  const created = await d.folder.create(id, renderCapture(c, area));
  return { ok: true, id, created, ...unknownArea(c.areaOrProject, area) };
}

/** What became of one capture. */
export function status(d: Pick<CaptureDeps, "outcomes">, id: string): Promise<CaptureStatus | null> {
  return d.outcomes.of(id);
}

/** Every capture that still needs something: waiting to be drafted, ready for review, or stuck. */
export function openCaptures(d: Pick<CaptureDeps, "outcomes">): Promise<CaptureStatus[]> {
  return d.outcomes.open();
}

const BUSY = "a drafting run is in progress: try again in a few minutes";

/**
 * Send a draft or a stuck capture back to be drafted, with new text, or as it is when `text` is
 * null. New text replaces the whole capture; the earlier version goes to the archive.
 */
export async function revise(d: CaptureDeps, id: string, text: CaptureText | null): Promise<{ ok: true; unknownArea?: string } | Refused> {
  const s = await d.outcomes.of(id);
  if (s === null) return { ok: false, reason: `there is no capture ${id}` };
  if (s.state === "landed") return { ok: false, reason: "it has already landed: save a new capture to add to its notes" };
  if (s.state === "dropped") return { ok: false, reason: "it was dropped: save it again with the change" };
  let extra = {};
  const current = await d.folder.read(id);
  if (text !== null) {
    const reason = textRefusal(text) ?? (current === null ? "only a text capture can be given new text" : null);
    if (reason !== null) return { ok: false, reason };
  }
  // Reopen first: if a run holds the engine, nothing has changed yet.
  if ((await d.engine.reopen(id)) === "busy") return { ok: false, reason: BUSY };
  if (text !== null) {
    const area = await target(d, text.areaOrProject);
    await d.folder.replace(id, reviseCapture(current ?? "", text, area));
    extra = unknownArea(text.areaOrProject, area);
  }
  await d.queue.remove(id);
  await refreshWaiting(d);
  return { ok: true, ...extra };
}

/** Approve or drop captures. One refusal doesn't stop the others. */
export async function decide(d: CaptureDeps, decisions: readonly Decision[]): Promise<DecisionResult[]> {
  const results = new Map<string, DecisionResult>();
  const valid: Decision[] = [];
  for (const x of decisions) {
    const reason = decisions.filter((y) => y.id === x.id).length > 1 ? "it was decided twice in one go" : cannot(x, await d.outcomes.of(x.id));
    if (reason === null) valid.push(x);
    else results.set(x.id, { id: x.id, result: "refused", reason });
  }
  if (valid.length > 0) {
    const applied = await d.engine.apply(valid);
    if (applied === "busy") {
      for (const x of valid) {
        await d.queue.add(x);
        results.set(x.id, { id: x.id, result: "recorded" });
      }
    } else {
      for (const r of applied) {
        await d.queue.remove(r.id);
        results.set(r.id, r);
      }
    }
    await refreshWaiting(d);
  }
  return [...new Set(decisions.map((x) => x.id))].flatMap((id) => results.get(id) ?? []);
}

/**
 * Put a note of a draft under another parent (#117). No sentence changes and no model is called,
 * but it is another draft: only the new ID can be approved.
 */
export async function setParent(d: CaptureDeps, c: ParentChange): Promise<{ ok: true; draft: string } | Refused> {
  const reason = cannot({ id: c.id, action: "approve", draft: c.draft }, await d.outcomes.of(c.id));
  if (reason !== null) return { ok: false, reason };
  const r = await d.engine.setParent(c);
  if (r === "busy") return { ok: false, reason: BUSY };
  if (!r.ok) return r;
  // A decision recorded for the earlier draft can't land any more.
  await d.queue.remove(c.id);
  await refreshWaiting(d);
  return r;
}

function cannot(x: Decision, s: CaptureStatus | null): string | null {
  if (s === null) return "there is no such capture";
  if (s.state === "landed") return "it has already landed";
  if (s.state === "dropped") return "it was already dropped";
  if (x.action === "drop") return null;
  if (s.state !== "ready") return "it has no draft to approve";
  return s.draft.id === x.draft ? null : staleDraft(s.draft.id);
}

/** The scheduled run: apply decisions made while the engine was busy, then draft what is waiting. Returns the exit code. */
export async function draftWaiting(d: CaptureDeps): Promise<number> {
  const exit = await d.engine.draft((await d.queue.all()).length > 0, async (apply) => {
    const queued = await d.queue.all();
    if (queued.length === 0) return;
    for (const r of await apply(queued)) {
      await d.queue.remove(r.id);
      d.log(`${r.id}: ${r.result}${"reason" in r ? ` (${r.reason})` : ""}`);
    }
  });
  await refreshWaiting(d);
  return exit;
}

/** Bring the inbox note in line with what is ready for review. */
export async function refreshWaiting(d: Pick<CaptureDeps, "outcomes" | "waiting">): Promise<void> {
  const ready = (await d.outcomes.open()).filter((s) => s.state === "ready" && s.decided === undefined);
  await d.waiting.update(ready.map(({ id, title }) => ({ id, title })));
}
