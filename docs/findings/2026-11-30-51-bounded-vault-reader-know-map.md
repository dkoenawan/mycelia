---
date: 2026-11-30
type: risk
title: SDK-tool replacement for Read/Glob/Grep is tested in-process only
pr: #57
issue: "#51"
---

# SDK-tool replacement for Read/Glob/Grep is tested in-process only

```mermaid
flowchart LR
  A[know tools via createSdkMcpServer] --> B[in-memory MCP transport: pass]
  A -.-> C[live CLI run with a model: not done]
  C -.-> D[gates #52 ingester change]
```

- The brief's ⚠ is unsettled: no model call was made in the unattended run, so a denied non-know tool call and the init tool list are unverified live.
- #52 must run one real capture with the `know` server before relying on it.
- Retrieval quality (20/20 top-3) was measured by the ranker's own author on fictional notes, so treat it as a smoke test.

Evidence: docs/research/know-reader-as-sdk-tools.md · docs/trails/2026-12-01-51-bounded-vault-reader-know-map.tsv (spike, eval rows) · src/know/adapters/sdk-tools.ts
