---
date: 2026-12-06
type: learning
title: A home-path regex needs a lookbehind to avoid prose false positives
pr: none
issue: #24
---

# A home-path regex needs a lookbehind to avoid prose false positives

| Input | Result |
|---|---|
| `/home/<user>` (any absolute home directory) | match |
| `unix/home/relative/windows` | no match (preceded by a path character) |

- Scanning prose showed `/home/` matches inside ordinary slash-separated words.
- The allow-list is for values (a third-party page slug), the lookbehind is for shape. Keep them apart.
- Nothing yet.

Evidence: integration/notion/test/privacy.test.ts:20 · trail row `design`
