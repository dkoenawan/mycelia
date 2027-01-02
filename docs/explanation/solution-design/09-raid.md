# 9. RAID

## Risks

- A hostile capture can still skew one draft or its filing (accepted in D6). Review is now a second chance to catch it.
- In the operator's own Claude project, a skill rather than code keeps Claude to the capture and goals commands (accepted in D23 and D28).
- Claude copies the saved goals into the chart page, so a slip there could show something the note doesn't hold. The draft's code guards the note, not the page.
- A hand edit of the goals draft in the same moment as a save or sign-off can be lost (accepted in D28).
- Web research for thin captures has not been run against a live model.
- Drafts waiting on the same topic do not see each other, so one may have to be drafted and reviewed twice.
- How alike two notes must be to count as overlapping is a guess.
- A Claude Code release can change the flags goal setting relies on.

## Assumptions

- One operator runs each install.
- Claude Code is installed and logged in wherever a run happens.
- A thread that a Claude project starts on the operator's machine has the plugin's skills. Not tested yet; if not, the plugin is installed there too.
- A later conversation can find the year's chart by its title and update it. Not tested yet; if not, it makes a new one.
- Word matching is enough to search the vault.

## Issues

- Which capabilities a second brain needs is open. File 04 lists what exists or is planned.
- The information architecture is open: whether today's structure is right, and whether to use Obsidian, Notion or both. D21 retires only Notion capture. Notion as the store would reopen C5. How the structure then grows is [#86](https://github.com/dkoenawan/mycelia/issues/86).
- How to keep building Mycelia apart from using it is open. Today it is two checkouts, one for each.
- No capability covers the roadmap's model routing.
- No health check yet, so failures are not pushed and G7 is not met.
- The Notion pull is live but to be retired ([#78](https://github.com/dkoenawan/mycelia/issues/78)).
- D16, if agreed, removes the terminal app from the README's roadmap (proposed).
- Projects, areas and archives have little built beyond folders and rules.
- The README says notes are kept in git, but `.gitignore` leaves them out.
- Old records stay outside the four folders until [the second onboarding step](https://github.com/dkoenawan/trellis/issues/12).

## Dependencies

- A Claude subscription and Claude Code, or an API key.
- The Notion API, until the connector is retired.
- Node.js, go-task and git, and python3 with PyYAML to create area notes.
- A private Claude project that can reach the operator's machine ([#93](https://github.com/dkoenawan/mycelia/issues/93)), before capture can move off Notion.
