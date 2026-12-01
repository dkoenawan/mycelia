// Agent-provider seam (DES-009, ADR-0007). The ingester's one model-driven step
// goes through this interface; #19 adds providers and configuration behind it.

export type JsonSchema = Record<string, unknown>;

/** What the agent may read. Absolute, realpath'd paths (DES-007). */
export interface ReadScope {
  root: string;
  excluded: string[];
}

/** The pipeline step a call belongs to (#52, #53). Fakes dispatch on it; the real provider ignores it. */
export type Stage = "plan" | "search" | "place" | "fold" | "draft" | "review";

export interface AgentRequest {
  stage: Stage;
  systemPrompt: string;
  userPrompt: string;
  outputSchema: JsonSchema;
  /** What the agent may read, or null for a call with no vault tools (plan, search and review). */
  readScope: ReadScope | null;
  /** How many web searches the call may make; 0 means no web tools. Only the search stage is above 0. */
  maxWebSearches: number;
  maxTurns: number;
  timeoutMs: number;
}

/**
 * ADR-0006 amendment (#53): no call has both vault tools and web tools. The vault stays off the
 * network even if a capture is hostile. Every provider calls this before it runs anything.
 */
export function assertIsolated(req: Pick<AgentRequest, "stage" | "readScope" | "maxWebSearches">): void {
  if (req.readScope !== null && req.maxWebSearches > 0) {
    throw new Error(`refused: the ${req.stage} call asks for vault tools and web tools together`);
  }
  if (req.maxWebSearches > 0 && req.stage !== "search") throw new Error(`refused: web tools are for the search stage, not ${req.stage}`);
}

export interface ToolCall {
  tool: string;
  path: string;
  allowed: boolean;
}

export interface AgentResult {
  /** Structured output when the provider returned one, else null (DES-012 parses rawText). */
  output: unknown;
  rawText: string;
  toolCalls: ToolCall[];
  usage: Record<string, number>;
}

export interface AgentProvider {
  readonly name: string;
  /** No vault writes. Throws ProviderNotReady with a message saying how to fix it. */
  preflight(): Promise<void>;
  run(req: AgentRequest): Promise<AgentResult>;
}

/** Preflight failed: exit 2, nothing changed (REQ-032). */
export class ProviderNotReady extends Error {
  override name = "ProviderNotReady";
}

/** Mid-run infrastructure fault (CLI crash, auth lost, rate or usage limit): exit 4, no strike (D12). */
export class ProviderUnavailable extends Error {
  override name = "ProviderUnavailable";
}

/** This item failed (timeout, turn cap, no result): strike counted (DES-016). */
export class AgentItemError extends Error {
  override name = "AgentItemError";
}

/** Tool-policy decision for one call (DES-010). `path` is what the log and ledger show. */
export interface ToolDecision {
  allowed: boolean;
  path: string;
  reason: string;
}

export type ToolDecider = (tool: string, input: unknown, scope: ReadScope) => ToolDecision;
