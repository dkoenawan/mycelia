// The capture folder (#95): 00-inbox/capture/, and the ingest ledger for the
// captures that have left it.
import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { ARCHIVE_CAPTURE_DIR } from "../../ingest/asks.ts";
import { listCapture } from "../../ingest/capture.ts";
import { atomicWrite } from "../../ingest/journal.ts";
import { Ledger } from "../../ingest/ledger.ts";
import { LEDGER_REL } from "../../ingest/run.ts";
import { TARGET_DIRS } from "../../ingest/targets.ts";
import { VaultIndex } from "../../ingest/vault.ts";
import type { CaptureFolder } from "../application/ports.ts";
import { CAPTURE_DIR, idOf } from "./names.ts";

/** Never overwrites, and never leaves half a file: a capture cut short by a full disk would count as saved. */
async function createExclusive(abs: string, content: string): Promise<void> {
  const tmp = path.join(path.dirname(abs), `.${randomUUID()}.tmp`);
  try {
    const fh = await open(tmp, "wx");
    try {
      await fh.writeFile(content);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await link(tmp, abs);
  } finally {
    await rm(tmp, { force: true });
  }
}

export class FsCaptureFolder implements CaptureFolder {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async known(): Promise<string[]> {
    const here = (await listCapture(this.root)).map((i) => idOf(i.name));
    const left = Ledger.readAll(path.join(this.root, LEDGER_REL)).flatMap((r) => (r.event === "item" && r.outcome === "ingested" ? [idOf(r.item)] : []));
    return [...new Set([...here, ...left])];
  }

  private async item(id: string): Promise<{ abs: string; text: string } | null> {
    const i = (await listCapture(this.root)).find((x) => idOf(x.name) === id);
    if (!i || i.classification.kind === "unsupported") return null;
    const abs = path.join(this.root, i.rel);
    return { abs, text: await readFile(abs, "utf8") };
  }

  async read(id: string): Promise<string | null> {
    return (await this.item(id))?.text ?? null;
  }

  async create(id: string, content: string): Promise<boolean> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`refusing an unsafe capture ID: ${id}`);
    try {
      await createExclusive(path.join(this.root, CAPTURE_DIR, `${id}.md`), content);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    }
  }

  async replace(id: string, content: string): Promise<void> {
    const cur = await this.item(id);
    if (!cur) throw new Error(`no capture ${id} to replace`);
    if (cur.text === content) return;
    const stem = VaultIndex.build(this.root).uniqueStem(`${id}-earlier`);
    await mkdir(path.join(this.root, ARCHIVE_CAPTURE_DIR), { recursive: true });
    await createExclusive(path.join(this.root, ARCHIVE_CAPTURE_DIR, `${stem}.md`), cur.text);
    await atomicWrite(cur.abs, content);
  }

  async targetExists(slug: string): Promise<boolean> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return false;
    for (const [dir] of TARGET_DIRS) {
      try {
        await readFile(path.join(this.root, dir, `${slug}.md`));
        return true;
      } catch {
        // not in this folder
      }
    }
    return false;
  }
}
