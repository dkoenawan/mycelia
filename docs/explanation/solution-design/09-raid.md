# 9. RAID

## Risks

- A hostile capture can still skew one note or its filing (accepted in D6).
- Web research for thin captures has not been run against a live model.
- How alike two notes must be to count as overlapping is a guess.
- A Claude Code release can change the flags goal setting relies on.

## Assumptions

- One operator runs each install.
- Claude Code is installed and logged in wherever a run happens.
- Word matching is enough to search the vault.

## Issues

- Which capabilities a second brain needs is open. File 04 lists what exists or is planned.
- The information architecture is open: whether today's structure is right, and whether to use Obsidian, Notion or both. D13 retires only Notion capture. Notion as the store would reopen C5. How the structure then grows is [#86](https://github.com/dkoenawan/mycelia/issues/86).
- How to keep building Mycelia apart from using it is open. Today it is two checkouts, one for each.
- No capability covers the roadmap's model routing.
- No health check yet, so failures are not pushed and G7 is not met.
- The note model and the ingester import each other ([#86](https://github.com/dkoenawan/mycelia/issues/86)).
- The Notion ingester is live but to be retired ([#78](https://github.com/dkoenawan/mycelia/issues/78)).
- D16, if agreed, removes the terminal app from the README's roadmap (proposed).
- Projects, areas and archives have little built beyond folders and rules.
- The README says notes are kept in git, but `.gitignore` leaves them out.
- Old records stay outside the four folders until [the second onboarding step](https://github.com/dkoenawan/trellis/issues/12).

## Dependencies

- A Claude subscription and Claude Code, or an API key.
- The Notion API, until the connector is retired.
- Node.js, go-task and git, and python3 with PyYAML to create area notes.
- [#75](https://github.com/dkoenawan/mycelia/issues/75) to [#77](https://github.com/dkoenawan/mycelia/issues/77) before capture can move off Notion.
