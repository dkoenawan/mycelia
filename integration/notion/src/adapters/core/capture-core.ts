// The capture core behind the connector's port (#97). This is the one file that
// knows both sides: a Notion row becomes a capture here, and nowhere else.
import { save, status } from "../../../../../src/capture/application/use-cases.ts";
import { captureCore } from "../../../../../src/capture/core.ts";
import type { NewCapture } from "../../../../../src/capture/domain/capture.ts";
import type { CaptureCore } from "../../application/ports.ts";
import { bodyWithOmissions, type Capture, type SavedState, type SourceRow } from "../../domain/capture.ts";

/** The channel label. It is also in the names of captures saved before the core existed, so a row stays one capture. */
export const CHANNEL = "notion";

/** A row as a capture. The Notion page's own address is never part of it (REQ-024). */
export function toCapture(row: SourceRow, c: Capture): NewCapture {
  return {
    channel: CHANNEL, sourceId: row.id, title: c.title || row.title, body: bodyWithOmissions(c),
    links: c.url ? [{ url: c.url, open: true }] : [], areaOrProject: c.hint, capturedAt: row.createdTime,
  };
}

export class CoreAdapter implements CaptureCore {
  private readonly core: ReturnType<typeof captureCore>;

  constructor(root: string, log: (m: string) => void) {
    this.core = captureCore({ root, log });
  }

  async save(row: SourceRow, c: Capture): Promise<string> {
    const r = await save(this.core, toCapture(row, c));
    if (!r.ok) throw new Error(r.reason);
    return `${r.id}.md`;
  }

  async stateOf(capture: string): Promise<SavedState | null> {
    const s = await status(this.core, capture.replace(/\.md$/, ""));
    if (s === null) return null;
    switch (s.state) {
      case "waiting":
      case "ready": return { state: "open" };
      case "landed": return { state: "landed" };
      case "dropped": return { state: "dropped", reason: s.reason };
      case "stuck": return { state: "stuck", reason: s.reason, ask: s.ask };
    }
  }
}
