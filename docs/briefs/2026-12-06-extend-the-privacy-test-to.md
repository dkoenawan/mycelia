---
issue: #24
branch: trellis/24-extend-the-privacy-test-to
date: 2026-12-06
anchor: "Non-goal: committing an operator's notes, estate or paths to the framework repository."
---

# Extend the privacy test to scan docs/

**Need:** The privacy test scans only `integration/` and `README.md`, so public docs (tutorials, how-to, reference, explanation, ADRs, briefs) are unchecked [code: integration/notion/test/privacy.test.ts:40]. A leak there (home path, ID, key, masculine pronoun for the operator) reaches a public repo with no gate [issue].
**Who:** The operator, whose notes and paths must stay out of the framework repo; any stranger reading it.
**Why now:** The Diátaxis docs and ADRs have grown (briefs, findings, trails, research), and a scan of `docs/` already hits 21 lines, mostly in `docs/sessions/archive` and one trail file [code: grep of docs/, untriaged].

```mermaid
flowchart LR
  subgraph Now
    a1[privacy test] --> a2[integration/ + README]
  end
  subgraph After
    b1[privacy test] --> b2[integration/ + README + docs/]
  end
```

**Success check:**
- `npm run check` fails when a planted home path, UUID, `ntn_` key or masculine pronoun is added under `docs/`, and passes on the cleaned tree.
- The existing planted-string test still passes and the current `docs/` content is clean or explicitly excluded.

**Out of scope:** New patterns, scanning `src/`, `control/` or `scripts/`, rewriting the history of docs.

**Assumptions:**
- ⚠ The ~21 existing hits are fixed in the docs where they are real leaks; `docs/sessions/archive` is excluded only if the issue's "session folders" carve-out fits, since it is also public [guess].
- Hits in prose that quote the patterns (e.g. an ADR about this test) need the same split-string trick or an allowlist [guess].
- The scan stays in the existing test file rather than a new gate [guess].
