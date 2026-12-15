// The research step (#53), behind the port #52 built. It is code, not a skill,
// so its limits and its isolation hold on unattended runs.
//
// Isolation (ADR-0006 amendment): the search call gets only a screened question
// and the web search tool. It has no vault access, and no call that has vault
// access has the web. Pages are read by the ingester's own guarded fetcher (GET
// only, private addresses refused), never by the model, and come back to the
// pipeline as untrusted data.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isIP } from "node:net";
import { parse } from "yaml";
import { AgentItemError, type AgentProvider } from "./agent/provider.ts";
import { fetchUrl, type FetchResult } from "./fetch.ts";
import { MAX_CHARS_PER_URL, MAX_CHARS_TOTAL, capText } from "./html-text.ts";
import { buildPrompt, dataLine } from "./prompt.ts";
import { SEARCH_SCHEMA, validateSearch } from "./stages.ts";

export interface ResearchRequest {
  /** What each planned topic must answer. */
  topics: readonly { title: string; questions: readonly string[] }[];
  /** What the capture leaves unanswered. */
  openQuestions: readonly string[];
}

export interface ResearchedSource {
  url: string;
  text: string;
}

/** Every count of one research step, for the ledger. */
export interface ResearchStats {
  /** Always 1: a round is one pass over the questions, with no follow-up (#53). */
  rounds: number;
  searches: number;
  pages: number;
  pagesFailed: number;
  /** Queries code refused to send, by reason. The query text is never recorded. */
  queriesDropped: number;
  droppedReasons: string[];
  timedOut: boolean;
}

export interface ResearchResult {
  sources: ResearchedSource[];
  stats: ResearchStats;
  /** Tokens and cost of the search calls, summed. */
  usage: Record<string, number>;
  /** Model calls made. */
  calls: number;
}

export interface ResearchPort {
  /** What the research found, with its counts. `sources` is empty when none could be had. Never throws for "nothing found". */
  research(req: ResearchRequest): Promise<ResearchResult>;
}

export const emptyStats = (): ResearchStats => ({ rounds: 1, searches: 0, pages: 0, pagesFailed: 0, queriesDropped: 0, droppedReasons: [], timedOut: false });

const nothing = (): ResearchResult => ({ sources: [], stats: emptyStats(), usage: {}, calls: 0 });

export const noResearch: ResearchPort = { research: () => Promise.resolve(nothing()) };

/** Test double: returns canned sources and records every request. */
export class FakeResearch implements ResearchPort {
  readonly requests: ResearchRequest[] = [];
  private readonly sources: ResearchedSource[] | null;

  constructor(sources: ResearchedSource[] | null) {
    this.sources = sources;
  }

  research(req: ResearchRequest): Promise<ResearchResult> {
    this.requests.push(req);
    if (!this.sources) return Promise.resolve(nothing());
    return Promise.resolve({ sources: this.sources, stats: { ...emptyStats(), pages: this.sources.length }, usage: {}, calls: 0 });
  }
}

// --- Config ------------------------------------------------------------------------

export interface ResearchLimits {
  /** Web searches per topic. */
  searches: number;
  /** Pages fetched per topic (attempts, so a dead link still counts). */
  pages: number;
  /** Seconds one topic's research may take. */
  timeoutSeconds: number;
}

export const DEFAULT_LIMITS: ResearchLimits = { searches: 3, pages: 4, timeoutSeconds: 180 };
const CEILING: ResearchLimits = { searches: 10, pages: 10, timeoutSeconds: 900 };

export interface ResearchConfig {
  enabled: boolean;
  limits: ResearchLimits;
  /** Terms that must never reach the web. Case-insensitive. Default empty. */
  blocklist: string[];
}

export const CONFIG_REL = "control/research.local.yaml";

function limit(v: unknown, dflt: number, max: number): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? Math.min(v, max) : dflt;
}

/**
 * Read the research config from `control/research.local.yaml` (gitignored, like every
 * `control/*.local.yaml`). Absent or unreadable gives the defaults: research off (a note says
 * only what its capture says, #73), the
 * documented limits, an empty block list. Unknown keys are ignored.
 */
export function loadResearchConfig(root: string): ResearchConfig {
  const file = path.join(root, CONFIG_REL);
  const cfg: ResearchConfig = { enabled: false, limits: { ...DEFAULT_LIMITS }, blocklist: [] };
  if (!existsSync(file)) return cfg;
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, "utf8"));
  } catch {
    return cfg;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
  const o = raw as Record<string, unknown>;
  if (o["enabled"] === true) cfg.enabled = true;
  const l = o["limits"];
  if (l && typeof l === "object" && !Array.isArray(l)) {
    const lo = l as Record<string, unknown>;
    cfg.limits = {
      searches: limit(lo["searches"], DEFAULT_LIMITS.searches, CEILING.searches),
      pages: limit(lo["pages"], DEFAULT_LIMITS.pages, CEILING.pages),
      timeoutSeconds: limit(lo["timeout_seconds"], DEFAULT_LIMITS.timeoutSeconds, CEILING.timeoutSeconds),
    };
  }
  const b = o["blocklist"];
  if (Array.isArray(b)) cfg.blocklist = b.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter((x) => x !== "");
  return cfg;
}

// --- Query screening ---------------------------------------------------------------

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/;
const IPV6 = /(?<![\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/i;
const CREDENTIAL_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*@/i;
const UNIX_PATH = /(?:^|[\s("'`=])(?:~|\.{1,2})?(?:\/[\w.@+-]+){2,}/;
const HOME_PATH = /(?:^|[\s("'`=])~\/[\w.@+-]+/;
const RELATIVE_PATH = /(?:^|[\s("'`=])\.{1,2}\/[\w.@+-]+/;
const WINDOWS_PATH = /\b[A-Za-z]:[\\/][^\s]+|\\\\[\w.-]+\\[\w.$-]+/;

const isAddress = (s: string): boolean => isIP(s) !== 0;

/**
 * Why a query must not leave the machine, or null when it may. Checks run on the
 * query alone, before anything is sent: an email, an IP address, a URL with
 * credentials, a filesystem path, or any term of the local block list.
 */
export function screenQuery(query: string, blocklist: readonly string[] = []): string | null {
  if (CREDENTIAL_URL.test(query)) return "URL with credentials";
  if (EMAIL.test(query)) return "email address";
  const v4 = IPV4.exec(query)?.[0];
  if (v4 !== undefined && isAddress(v4)) return "IP address";
  const v6 = IPV6.exec(query)?.[0];
  if (v6 !== undefined && isAddress(v6)) return "IP address";
  if (UNIX_PATH.test(query) || HOME_PATH.test(query) || RELATIVE_PATH.test(query) || WINDOWS_PATH.test(query)) return "filesystem path";
  const lower = query.toLowerCase();
  for (const term of blocklist) if (term !== "" && lower.includes(term.toLowerCase())) return "blocked term";
  return null;
}

// --- The researcher ------------------------------------------------------------------

export interface ResearcherOptions {
  provider: AgentProvider;
  config: ResearchConfig;
  env: NodeJS.ProcessEnv;
  log: (msg: string) => void;
  /** Test seam: the guarded fetcher. */
  fetch?: (url: string, env: NodeJS.ProcessEnv) => Promise<FetchResult>;
  now?: () => number;
}

const SEARCH_CALL_MS = 90_000;

/** Search with the provider's web tool, read with the guarded fetcher, within the configured limits. */
export class Researcher implements ResearchPort {
  private readonly o: ResearcherOptions;

  constructor(o: ResearcherOptions) {
    this.o = o;
  }

  async research(req: ResearchRequest): Promise<ResearchResult> {
    const { config, log } = this.o;
    const stats = emptyStats();
    const usage: Record<string, number> = {};
    let calls = 0;
    if (!config.enabled) {
      log("  research: switched off in the config");
      return nothing();
    }
    const now = this.o.now ?? Date.now;
    const fetchPage = this.o.fetch ?? fetchUrl;
    const sources: ResearchedSource[] = [];
    const seen = new Set<string>();
    let budget = MAX_CHARS_TOTAL;

    for (const topic of req.topics) {
      if (budget <= 0) break; // nothing more could be kept
      const deadline = now() + config.limits.timeoutSeconds * 1000;
      const left = (): number => deadline - now();
      // Screen first: a dropped query costs no search. At most `searches` queries go out per topic.
      const queries: string[] = [];
      for (const q of [...topic.questions, ...req.openQuestions]) {
        const query = dataLine(q, 200);
        if (query === "" || queries.includes(query)) continue;
        const why = screenQuery(query, config.blocklist);
        if (why !== null) {
          stats.queriesDropped++;
          stats.droppedReasons.push(why);
          log(`  research: dropped a query (${why})`);
          continue;
        }
        queries.push(query);
      }
      const urls: string[] = [];
      for (const query of queries.slice(0, config.limits.searches)) {
        if (left() <= 0) { stats.timedOut = true; break; }
        const built = buildPrompt("search", (w) => ["Find pages that answer this question.", "", w("question", "plan", query)]);
        stats.searches++;
        calls++;
        let res;
        try {
          res = await this.o.provider.run({
            stage: "search", systemPrompt: built.systemPrompt, userPrompt: built.userPrompt, outputSchema: SEARCH_SCHEMA,
            access: { kind: "web", maxSearches: 1 }, maxTurns: 4, timeoutMs: Math.min(SEARCH_CALL_MS, Math.max(1000, left())),
          });
        } catch (e) {
          if (e instanceof AgentItemError) { log(`  research: a search failed (${e.message})`); continue; }
          throw e; // ProviderUnavailable stops the run, as for any call
        }
        for (const [k, v] of Object.entries(res.usage)) if (typeof v === "number" && Number.isFinite(v)) usage[k] = (usage[k] ?? 0) + v;
        const v = validateSearch(res.output ?? null, { canary: built.canary, all: [built.canary, built.blockNonce] });
        if (!v.ok) { log(`  research: a search answer was invalid (${v.problems.join("; ")})`); continue; }
        for (const u of v.value) if (!urls.includes(u) && !seen.has(u)) urls.push(u);
      }
      // Read pages with the guarded fetcher, at most `pages` attempts for this topic.
      let attempts = 0;
      for (const url of urls) {
        if (attempts >= config.limits.pages) break;
        if (left() <= 0) { stats.timedOut = true; break; }
        attempts++;
        seen.add(url);
        const page = await fetchPage(url, this.o.env);
        if (!page.ok) { stats.pagesFailed++; log(`  research: couldn't read a page (${page.error})`); continue; }
        const text = capText(page.text, Math.min(MAX_CHARS_PER_URL, budget));
        if (text.trim() === "") { stats.pagesFailed++; continue; }
        budget -= text.length;
        stats.pages++;
        sources.push({ url, text });
        if (budget <= 0) break;
      }
    }
    log(`  research: ${String(stats.searches)} search(es), ${String(stats.pages)} page(s), ${String(stats.queriesDropped)} query(ies) dropped`);
    return { sources, stats, usage, calls };
  }
}

/** The research step an ingest run uses: the config at `control/research.local.yaml` over the provider's web search. */
export function createResearch(root: string, provider: AgentProvider, env: NodeJS.ProcessEnv, log: (msg: string) => void): ResearchPort {
  return new Researcher({ provider, config: loadResearchConfig(root), env, log });
}
