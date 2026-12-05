// Session state and the miss log for the bounded reader, under `.state/know/`
// (gitignored, local; ADR-0006's local-state rule). A session is one small JSON
// file named by a validated id, so a hostile id can't leave the folder.
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { newSession, type Command, type Session } from "../application/reader.ts";

export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const stateDir = (root: string): string => path.join(root, ".state", "know");

export function loadSession(root: string, id: string): Session {
  try {
    const v: unknown = JSON.parse(readFileSync(path.join(stateDir(root), "sessions", `${id}.json`), "utf8"));
    if (v && typeof v === "object") {
      const { tokens, opens } = v as { tokens?: unknown; opens?: unknown };
      if (typeof tokens === "number" && Number.isFinite(tokens) && Array.isArray(opens)) {
        return { tokens: Math.max(0, tokens), opens: opens.filter((o): o is string => typeof o === "string") };
      }
    }
  } catch {
    // no session yet, or unreadable: start a new one
  }
  return newSession();
}

export function saveSession(root: string, id: string, session: Session): void {
  const dir = path.join(stateDir(root), "sessions");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(session)}\n`);
  renameSync(tmp, file);
}

/** Record a command refused at the budget limit: what the agent still wanted. */
export function logMiss(root: string, sessionId: string, command: Command, arg: string): void {
  mkdirSync(stateDir(root), { recursive: true });
  appendFileSync(path.join(stateDir(root), "misses.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), session: sessionId, command, arg })}\n`);
}
