// Puts the capture core together (#95): the use cases with their real adapters.
// Channels in this repository get the core here; every other channel runs the
// `mycelia capture` commands, which do the same.
import { ClaudeCodeProvider } from "../ingest/agent/claude-code.ts";
import type { AgentProvider } from "../ingest/agent/provider.ts";
import { IngestEngine } from "./adapters/engine.ts";
import { FsCaptureFolder } from "./adapters/folder.ts";
import { EngineOutcomes } from "./adapters/outcomes.ts";
import { FsDecisionQueue } from "./adapters/queue.ts";
import { FsWaitingList } from "./adapters/waiting-note.ts";
import type { CaptureDeps } from "./application/ports.ts";

export interface CoreOptions {
  root: string;
  log: (m: string) => void;
  now?: () => Date;
  provider?: () => AgentProvider;
  env?: NodeJS.ProcessEnv;
  signals?: boolean;
  patienceMs?: number;
}

export function captureCore(o: CoreOptions): CaptureDeps & { engine: IngestEngine } {
  const now = o.now ?? (() => new Date());
  const clock = { now };
  const queue = new FsDecisionQueue(o.root);
  return {
    folder: new FsCaptureFolder(o.root),
    outcomes: new EngineOutcomes(o.root, queue),
    engine: new IngestEngine({
      root: o.root, now, log: o.log, provider: o.provider ?? (() => new ClaudeCodeProvider()),
      ...(o.env ? { env: o.env } : {}), ...(o.signals === undefined ? {} : { signals: o.signals }), ...(o.patienceMs === undefined ? {} : { patienceMs: o.patienceMs }),
    }),
    queue, waiting: new FsWaitingList(o.root, clock, o.log), clock, log: o.log,
  };
}
