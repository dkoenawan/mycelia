// A made-up vault from before parents (#116): two areas, two subjects, one topic, an unfiled note, a
// correction, a chain that is six levels deep once it has parents, and areas that link single notes.
import { FakeProvider, structured } from "../../src/notes/adapters/fake.ts";
import type { AgentRequest } from "../../src/notes/application/ports.ts";
import { hub, resource } from "./know.ts";
import { canaryOf } from "./staged.ts";
import { note } from "./vault.ts";

const R = "30-resources";
const RELATED = (area: string): string => `\n## Related\n\n- [[${area}]]\n`;

export const OLD: Record<string, string> = {
  "20-areas/cooking.md": note("cooking", "Food at home", "Notes on food.\n\n## Resources\n\n- [[loaf]]\n- [[sourdough]]\n- [[seed-trays]]\n- Read [[starter-care]] before a holiday.\n\n## Plans\n\nCook more.\n"),
  "20-areas/gardening.md": note("gardening", "The garden"),
  [`${R}/baking/baking.md`]: hub("baking", "- [[loaf]]", "Covers baking."),
  [`${R}/baking/loaf.md`]: resource("loaf", { extra: RELATED("cooking") }),
  [`${R}/baking/bread/bread.md`]: hub("bread", "- [[sourdough]]", "Covers bread."),
  [`${R}/baking/bread/sourdough.md`]: resource("sourdough", { extra: `${RELATED("cooking")}- [[gardening]]\n\nMore on [[cooking]] in the area note.\n` }),
  [`${R}/baking/starter-care.md`]: resource("starter-care"),
  [`${R}/baking/feeding-a-starter.md`]: resource("feeding-a-starter"),
  [`${R}/herbs/herbs.md`]: hub("herbs", "", "Covers herbs."),
  [`${R}/seed-trays.md`]: resource("seed-trays"),
  [`${R}/baking/weigh-flour.md`]: resource("weigh-flour", { type: "feedback", kind: null, extra: "\nSee [[cooking]].\n" }),
};

/** What a sensible reader would answer. starter-care and what is inside it belong with bread, one folder down. */
export const ANSWERS: Record<string, string> = {
  baking: "cooking", bread: "baking", loaf: "bread", sourdough: "bread", "starter-care": "sourdough", "feeding-a-starter": "starter-care", herbs: "gardening", "seed-trays": "herbs",
};

/** The names a request asks a parent for. */
export const askedFor = (req: AgentRequest): string[] => (/source="need"[^\n]*>>>\n([\s\S]*?)\n<<<END/.exec(req.userPrompt)?.[1] ?? "").split("\n");

/** A model that answers from a list, one list per call; the last one repeats. */
export function suggesting(...rounds: Record<string, string>[]): FakeProvider {
  return new FakeProvider((req, n) => {
    const answers = rounds[Math.min(n, rounds.length) - 1] ?? {};
    return structured({ canary: canaryOf(req), parents: askedFor(req).map((s) => ({ note: s, parent: answers[s] ?? "", reason: "it is part of it" })) });
  });
}
