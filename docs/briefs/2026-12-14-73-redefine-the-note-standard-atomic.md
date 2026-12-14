---
issue: "#73"
branch: trellis/73-redefine-the-note-standard-atomic
date: 2026-12-14
anchor: "Vault structure and conventions: PARA directories, note format and linking, as plain Markdown in git, readable without mycelia."
---

# Resource notes are padded templates, not atomic notes

**Need:** nothing defines a good note. Every resource note gets one seven-section template [code: docs/reference/note-format.md "Sections"], `kind` only lets it drop some [code: src/ingest/stages.ts:31], and thin captures are topped up with added background [code: src/ingest/prompts/draft.txt:10]. Notes mix all Diátaxis types, run long, and are mostly not the operator's words [issue].
**Who:** the operator, whenever they read a filed or rewritten note: a complete 15-line capture became 95 lines; a 62-line note became 153 and lost their own context [issue].
**Why now:** each ingest adds more notes to prune or redo, which is workload mycelia exists to remove. Target Fri 18 Dec 2026 [issue].

```mermaid
flowchart LR
  subgraph Now
    a1[capture] --> a2[one template + added background] --> a3[long, mixed note]
  end
  subgraph After
    b1[capture] --> b2[one type, its own sections] --> b3[atomic note + links out]
  end
```

**Success check:**
- The standard names the four types (tutorial, how-to, reference, explanation), each with its own sections, plus atomicity and anti-over-split rules; `mycelia know check` and the ingest gate reject a note missing its type's section or carrying another type's.
- Re-running #73's two examples gives: the how-to has no explanation sections or added background; the mixed note separates by type, keeps the operator's own details, and doesn't split small variations.

**Out of scope:** bulk-migrating existing vault notes; tuning note quality from real use (#64); sizing by topic, already done (#66).

**Assumptions:**
- ⚠ "Stop adding background" means no note text beyond what the capture or cited research pages carry. Web research with cited sources for thin captures stays (#52), but it isn't used to fill sections. If the operator meant no research at all, this is wrong.
- `concept` is renamed to explanation and `tutorial` is added; existing `concept` or kind-less notes must not all fail `know check` before they are migrated.
- Folding into an existing note stays additive, and folded or `type: feedback` notes keep their current protections.
- The two examples are private vault content: they are checked in the operator's instance or on fictional stand-ins, never committed here.
