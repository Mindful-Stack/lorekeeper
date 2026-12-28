---
name: delivering-stories
description: Use when work starts on a story named by its key in the Reeve planner ("start GRA-596"), when a pull request naming a story key becomes ready for review or merges, or when a story's acceptance criteria were checked ("GRA-596 passed QA"). Moves the story at that moment. Not for planning or refining work.
---

# Delivering stories

Run the detector first (step 1). Without the planner, stop silently (kb/ADR-0005 R1): no
announcement, no report. With it, announce: "Using the delivering-stories skill." and open the final
report with the same sentence, since a non-interactive session shows only that.

A story moves when its work happens, by its owner or the agent working for them (kb/ADR-0028).
`<plugin-root>` is the plugin's root directory, two levels above this skill's base directory (the
path shown when the skill loads); write it out as an absolute path. Read
`<plugin-root>/references/reeve-cli.md`, *Detection and the binary*, *Updating the CLI* and *Moving stories*, first:
they hold the contract, and this skill does not repeat it.

Do nothing here when a plan or stack run is already moving these stories.

1. Run `node <plugin-root>/scripts/reeve-detect.js`. Unless it prints `"present":true` and
   `"signed_in":true`, stop and say nothing about the planner (nor the skill). When it prints `"update_offered":true`, or a `reeve` command prints a line that starts with `note: this reeve is build`, follow *Updating the CLI* in `<plugin-root>/references/reeve-cli.md` between two planner commands.
2. Find the moment and the stories:
   - work starts: the key the user named;
   - a pull request is ready for review or merged: the keys in its description's `## Stories`.
     Use the description the user gave, else `gh pr view <n> --json body,isDraft,state,baseRefName`.
     A draft is not ready; merged means `MERGED` into the default branch
     (`gh repo view <owner/repo> --json defaultBranchRef`). A PR in a stack goes through the stack
     skill's *advance* instead. A missing or empty
     section: ask which stories it completes and write the section (`gh pr edit`) once confirmed;
   - criteria checked: the key the user named, and which of its criteria passed, failed or are not yet tested.
3. For each story, `reeve story context <KEY> --json`, then the move *Moving stories* gives for that
   moment, with its rules on stories further along, someone else's story, refusals and conflicts. For
   checked criteria, follow *Verifying criteria* in the reference.
4. Report one line per story: its key and from → to, or why it did not move, and for a refusal the
   reasons in the reference's wording, and the override a person could run only when the reference
   says to show it (every reason overridable). A refused move after a check or uncheck leaves those
   ticks written: say which criteria are now ticked or unticked.
