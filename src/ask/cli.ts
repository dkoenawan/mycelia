// The ask commands of the `know` group (#51, #66), called by src/know.ts:
//
//   mycelia know ask "question"   the reader call: a short answer citing the notes it used
//   mycelia know map [name] | find "words" | near slug | open slug [heading]
//                                 the reader's tools, one call each
//
// Search and the reader are in src/notes; this is only the commands.
// Exit codes: 0 answered; 1 nothing was found, or the answer was refused; 2 usage
// error; 4 the model is unavailable (ask).
import { vaultAccessAt, vaultFiles } from "../notes/adapters.ts";
import { AgentItemError, askVault, KnowReader, ProviderUnavailable, type AgentProvider } from "../notes/index.ts";

const EXIT = { ok: 0, problems: 1, usage: 2, stopped: 4 } as const;

export type AskCommand = "ask" | "map" | "find" | "near" | "open";

export interface AskDeps {
  /** The vault (the repository root). */
  root: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The model. Tests inject a fake; the CLI leaves it unset. */
  provider?: (() => AgentProvider) | undefined;
}

function cmdRead(cmd: Exclude<AskCommand, "ask">, args: string[], deps: AskDeps): number {
  const reader = new KnowReader(vaultFiles(deps.root).notes());
  const reply =
    cmd === "map" ? reader.map(args[0]) :
    cmd === "find" ? reader.find(args.join(" ")) :
    cmd === "near" ? reader.near(args[0] ?? "") :
    reader.open(args[0] ?? "", args.slice(1).join(" "));
  deps.out(reply.text);
  return reply.kind === "ok" ? EXIT.ok : reply.kind === "usage" ? EXIT.usage : EXIT.problems;
}

async function cmdAsk(args: string[], deps: AskDeps): Promise<number> {
  const question = args.join(" ").trim();
  if (question === "") { deps.err('usage: mycelia know ask "question"'); return EXIT.usage; }
  try {
    const provider = deps.provider ? deps.provider() : new (await import("../notes/claude.ts")).ClaudeCodeProvider();
    const r = await askVault(provider, vaultFiles(deps.root), vaultAccessAt(deps.root), [{ id: "q", text: question }]);
    const a = r.answers[0];
    deps.out(a?.answer ?? "(no answer)");
    for (const c of a?.cites ?? []) deps.out(`- ${c.slug}${c.heading ? ` (${c.heading})` : ""}`);
    return a && a.cites.length > 0 ? EXIT.ok : EXIT.problems;
  } catch (e) {
    if (e instanceof ProviderUnavailable) { deps.err(`know ask: the model is unavailable (${e.message})`); return EXIT.stopped; }
    if (e instanceof AgentItemError) { deps.err(`know ask: ${e.message}`); return EXIT.problems; }
    throw e;
  }
}

/** Run one ask command. Returns the exit code. */
export function run(cmd: AskCommand, args: string[], deps: AskDeps): Promise<number> {
  return cmd === "ask" ? cmdAsk(args, deps) : Promise.resolve(cmdRead(cmd, args, deps));
}
