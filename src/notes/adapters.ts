// The adapters of the notes module, for other modules' adapters and commands: the
// vault's files, the lock, journal and ledger, the write session and the research
// config. The Claude client is in claude.ts, so that using these doesn't load its SDK.
export { atomicWrite, Journal, moveNoClobber, sha256File } from "./adapters/journal.ts";
export { Ledger } from "./adapters/ledger.ts";
export { acquireLock, type Lock } from "./adapters/lock.ts";
export { loadResearchConfig, screenQuery } from "./adapters/research.ts";
export { gitIgnoreProbes, openWriteSession, writePreflight, type SessionOptions } from "./adapters/session.ts";
export { vaultAccessAt } from "./adapters/targets.ts";
export { buildNames, readIndex, scanAsks, vaultFiles } from "./adapters/vault-files.ts";
