// Agent-provider seam (DES-009, ADR-0007). The ingester's one model-driven step
// goes through this interface; #19 adds providers and configuration behind it.

export type JsonSchema = Record<string, unknown>;

/** The pipeline step a call belongs to (#52, #53). Fakes dispatch on it; providers check its access against STAGE_ACCESS. */
export type Stage = "plan" | "search" | "read" | "place" | "fold" | "draft" | "review";

/**
 * What a call may use besides its structured output: nothing, the vault, or the web. One value, so a
 * call with both can't be written (ADR-0006 amendment, ADR-0011 amendment #66). Vault paths are
 * absolute and realpath'd (DES-007).
 */
export type Access =
  | { kind: "none" }
  | { kind: "vault"; root: string; excluded: string[] }
  | { kind: "web"; maxSearches: number };
export type VaultAccess = Extract<Access, { kind: "vault" }>;
export const NO_ACCESS: Access = { kind: "none" };

/** The one kind of tool access each stage may be given; any stage may have none. */
export const STAGE_ACCESS: Record<Stage, Access["kind"]> = {
  plan: "none", search: "web", read: "vault", place: "vault", fold: "vault", draft: "vault", review: "none",
};

export interface AgentRequest {
  stage: Stage;
  systemPrompt: string;
  userPrompt: string;
  outputSchema: JsonSchema;
  access: Access;
  maxTurns: number;
  timeoutMs: number;
}

/** Every provider calls this before it runs anything: a stage gets only the access its row allows. */
export function checkAccess(req: Pick<AgentRequest, "stage" | "access">): void {
  if (req.access.kind !== "none" && STAGE_ACCESS[req.stage] !== req.access.kind) {
    throw new Error(`refused: the ${req.stage} call may not have ${req.access.kind} tools`);
  }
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

export type ToolDecider = (tool: string, input: unknown, scope: VaultAccess) => ToolDecision;
