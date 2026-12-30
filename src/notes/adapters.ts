// The adapters of the notes module, for other modules' adapters and commands:
// reading the vault's files. The Claude client is in claude.ts, so that using these
// doesn't load its SDK.
export { FlatTargetIndex, vaultAccessAt, type Target } from "./adapters/targets.ts";
export { buildNames, readFrontmatter, readIndex, vaultFiles } from "./adapters/vault-files.ts";
