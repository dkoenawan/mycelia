# Set the year's goals from a Claude project

Talk your goals through with Claude in your own project, see each main goal as a 9 × 9 Mandala Chart, and sign the year off there. You can stop at any point and carry on in another conversation.

You need a private Claude project with the Mycelia plugin that can reach your machine. [Steps 3 and 4 of the capture guide](capture-from-a-claude-project.md#3-add-the-plugin) set that up. It also helps to have notes in `20-areas/`, since each pillar belongs to an area.

## 1. Check that your machine is up to date

In the top folder of your vault:

```bash
npx mycelia goals show 2027
```

It prints what is saved for the year as JSON, with `"state": "none"` if there is nothing. If it prints a list of commands instead, update your checkout first.

## 2. Talk it through

In the project, say "let's set my goals for 2027". You can paste a list you already have. Claude asks for one thing at a time:

1. Your main goal.
2. Its pillars, up to 8, and the area each belongs to.
3. Each pillar's actions, up to 8.
4. Any other main goal, then your secondary goals.

Ask for ideas when you are stuck. A suggestion goes on the chart only once you take it.

Claude saves a draft as you go, and gives you a link to a private page named `2027 goals`. Empty cells are dashed, and a pillar with no area yet is marked. A chart with empty cells is fine.

## 3. Come back later

Say "carry on with my 2027 goals", also in a new conversation. Claude starts from the saved draft and updates the same page.

You can edit the draft by hand in between, in `00-inbox/2027-goals.md`. Claude then has to show it to you again before it can save or sign off. A save drops what the chart can't hold, such as a cadence, linked notes or your own text, so Claude asks you first.

## 4. Sign off

Say that you want to sign off. Claude shows the draft once more and lists what is in the note but not on the chart. Say yes to that draft, and it becomes your goals for the year, in `01-vision/2027-goals.md`. Goals you signed off earlier for that year move to `40-archive/vision/`.

Check it from the machine if you like:

```bash
npx mycelia goals validate 01-vision/2027-goals.md
```

## If something is off

| You see | Do |
|---|---|
| "Upgrade Mycelia on your machine" | Update the checkout there, then run `task deps:node` |
| Claude can't reach the machine | Carry on talking. Nothing is saved until it is back, and Claude then shows what is saved there first |
| "The draft has changed since it was shown" | Look at the new chart, then say how to go on |
| "has errors, so it can't be shown" | Fix the line it names in the note by hand, then ask again |
| The page is gone | Ask Claude to draw the chart again. Your goals are in the note, not on the page |

You can also set goals in the terminal, with `npx mycelia goals session 2027`. Why both exist is in [how year goals work](../explanation/year-goals/overview.md), and every command is in the [format reference](../reference/year-goals/format.md#commands).
