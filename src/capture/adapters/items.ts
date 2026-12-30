// The capture folder's files: listing, classification and re-hashing (DES-004).
import { lstat, readFile, readdir, readlink, stat } from "node:fs/promises";
import path from "node:path";
import { CAPTURE_DIR, countWords, sha256, splitFrontmatter } from "../../notes/index.ts";
import { CaptureFolderMissing, type CaptureItem } from "../application/item.ts";
import type { CaptureItems } from "../application/ports.ts";

/** "PDF captures aren't supported yet" style detail, or the symlink wording. */
function unsupportedDetail(name: string): string {
  const ext = path.extname(name).slice(1);
  return ext ? `${ext.toUpperCase()} captures aren't supported yet` : "files without a .md or .txt extension aren't supported yet";
}

export async function listCapture(root: string): Promise<CaptureItem[]> {
  const dir = path.join(root, CAPTURE_DIR);
  const items: CaptureItem[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    throw new CaptureFolderMissing(`${CAPTURE_DIR}/ is missing. Restore it from the framework (git checkout -- ${CAPTURE_DIR}), then retry. Nothing was changed.`);
  });
  for (const e of entries) {
    if (e.name === "README.md" || e.name.startsWith(".")) continue;
    if (e.isDirectory()) continue;
    const rel = `${CAPTURE_DIR}/${e.name}`;
    const abs = path.join(root, rel);
    const ls = await lstat(abs, { bigint: true });
    if (ls.isSymbolicLink() || !ls.isFile()) {
      const sha = ls.isSymbolicLink() ? sha256(`symlink:${await readlink(abs)}`) : sha256(`special:${e.name}`);
      items.push({ name: e.name, rel, mtimeNs: ls.mtimeNs, sha, classification: { kind: "unsupported", detail: "symlinks and special files aren't supported" } });
      continue;
    }
    const buf = await readFile(abs);
    const sha = sha256(buf);
    const ext = path.extname(e.name).slice(1).toLowerCase();
    if (ext !== "md" && ext !== "txt") {
      items.push({ name: e.name, rel, mtimeNs: ls.mtimeNs, sha, classification: { kind: "unsupported", detail: unsupportedDetail(e.name) } });
      continue;
    }
    const text = buf.toString("utf8");
    const body = splitFrontmatter(text).body;
    items.push({
      name: e.name, rel, mtimeNs: ls.mtimeNs, sha,
      classification: countWords(body) === 0 ? { kind: "empty" } : { kind: "supported", ext, text },
    });
  }
  return items;
}

/** Current content hash of a capture item, or null if it's gone (D13 re-hash). */
export async function currentSha(root: string, item: CaptureItem): Promise<string | null> {
  const abs = path.join(root, item.rel);
  try {
    const ls = await lstat(abs);
    if (ls.isSymbolicLink()) return sha256(`symlink:${await readlink(abs)}`);
    if (!(await stat(abs)).isFile()) return sha256(`special:${item.name}`);
    return sha256(await readFile(abs));
  } catch {
    return null;
  }
}

/** The capture folder at `root`, for the run. */
export function captureItems(root: string): CaptureItems {
  return { list: () => listCapture(root), sha: (item) => currentSha(root, item) };
}
