---
name: drift-check
description: >
  Manual skill: run it only when the user asks. Checks that what comments in code,
  living design docs, and the PR description say is still true of the code on the current
  branch: explanations that were accurate once but were left behind when the code changed
  (a comment describing the old retry logic, a design doc naming a renamed service, a PR
  body promising something the diff no longer does). Reports each with evidence, then
  offers fixes. Not for manifest or repo-settings drift (household.json vs GitHub).
when_to_use: >
  "check docs/comments for drift", "are the comments still right", "is the PR description
  still accurate", "did I leave stale docs", "check comments/design docs
  against the code", "anything outdated after this refactor", "pre-merge
  sanity check on docs".
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/drift-check.js *)
  - Bash(gh pr view:*)
  - Bash(gh pr diff:*)
---

# drift-check

Finds statements that *used to be true*. The same check runs in three places:

| Where | What goes stale |
|---|---|
| **Code comments** | docstrings, inline explanations, "we do X because Y", TODO context |
| **Living design docs** | `docs/`, `specs/`, `design*.md`, `README.md`, `CLAUDE.md`, architecture docs |
| **PR description** | the open PR's body, usually written before the last few commits |

Scope is **the current branch vs its base**, including uncommitted edits.
The branch is where drift gets introduced, and that's the cheapest time to
catch it. A whole-repo audit isn't what this skill is for.

**Not for manifest or repo-settings drift.** In a household "drift" can mean
`household.json` vs what GitHub holds. This skill doesn't check that; use the
household's own policy audit instead.

**Manual only.** Nothing runs it for you: no hook, no `/lore:review` step. Run it
when you want it.

## Out of scope

These describe a moment in time, so they are *expected* to differ from the code today:

- **ADRs.** The gatherer takes the ADR homes from the manifest: the repo's own home
  (`adrDir` in its `household.json` entry, else `adr.localDir`, else `docs/adr`), the
  team knowledge base's shared home and any other knowledge base's. Outside a household it
  reads `.lorekeeper/config.json`. Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/adr-lint.js homes`
  to see what it resolved.
- **A knowledge base checked out inside the repo** (the manifest's `knowledge_base` and
  `shared_knowledge_bases`), which has its own update flow (`lore:knowledge-update`).
  If you notice drift there, mention it in one line and don't fix it here.
  When the knowledge base is its own repo, a run with `--repo <that repo>` does check its docs, minus its ADR home.
- **Dated plans/specs** (`docs/plans/2026-…-design.md`, anything named `YYYY-MM-DD-*`)
  and **changelogs**.

The gatherer already excludes these and prints what it skipped under its header. Don't flag
them if you run into them another way.

## Workflow

### 1. Gather candidates

Point `--repo` at the checkout or worktree to check (default: the current directory):

    node ${CLAUDE_PLUGIN_ROOT}/scripts/drift-check.js --repo service
    node ${CLAUDE_PLUGIN_ROOT}/scripts/drift-check.js --repo service-pr884 --pr 884
    node ${CLAUDE_PLUGIN_ROOT}/scripts/drift-check.js --repo service-pr1069 --base feat/gra-707-durable-storage

`--no-pr` skips the `gh pr view` lookup; `--json` prints the raw bundle, with the same
snake_case keys as the workspace CLI it replaced (`changed_files`, `merge_base`,
`renamed_or_deleted`, …) plus `exclusions` and `head`.

Pass `--base` for a stacked PR whose base is another feature branch.
The base defaults to the PR's base branch, then `origin/HEAD`, `main`, and
`master`. The script doesn't fetch. If `origin/<base>` looks old, ask before
fetching.
Don't pipe the output: permission rules don't span `|`.

The bundle has four sections:

1. **Comments in or next to changed code.** These are the most common source of
   drift: the code under a comment changed but the comment didn't.
2. **Prose still naming things this branch removed.** Identifiers or paths that
   no longer exist anywhere in the code, yet a comment or doc still mentions
   them. These are close to certain drift, so check them first.
3. **Living docs that mention a changed file or symbol.** The doc may describe
   behaviour the branch changed.
4. **The PR description.**

If the header shows a **Working-tree changes** block, the working tree has uncommitted
or untracked work. Check comments and docs against the working tree. A clean tree is no
proof the PR has your commits: local `HEAD` can be ahead of what was pushed, and the header
says so when it differs from the PR head. Always check the PR body against the PR itself,
`gh pr diff <number>` (or its head SHA, `gh pr view <number> --json headRefOid`), never
against local `HEAD`.
Mark with ⏳ any PR-body finding that only becomes true once local work lands.
Untracked files feed the symbol search, but their own comments aren't
listed: they were written together with the code they describe.

### 2. Verify every claim against the code

The script only finds *where to look*. It can't tell what a sentence claims.
For each candidate:

1. **State the claim** in one line: what does this comment, doc line or PR sentence say is true?
2. **Find the truth.** Read the code it describes as it is now (open the file,
   don't rely on the diff alone), and check `git diff <merge-base>` to see what changed.
   If the claim cites another repo, PR or config ("service#883 sets nginx to
   ~150 s"), check that source directly (`gh pr diff 883 -R <owner>/service`,
   or the sibling checkout). Numbers copied between repos drift silently, and
   the other repo is the one that decides them.
3. **Decide:**
   - **Stale**: the claim is now false. Examples: it names a method, config key,
     endpoint, default value, status code, retry count or file that is different
     or gone; it describes an order of operations or error handling that changed;
     it says "only X calls this" when Y now does too.
   - **Incomplete**: still true, but it leaves out something the branch added,
     and a reader would come away with the wrong idea (e.g. "returns the
     cached value" when it now falls through to the network on a miss).
   - **Fine**: still accurate. Say nothing about it.

Also read the **whole docstring or header comment** of every function or class
the diff touched, not only the lines the script listed. Contract comments
(params, return values, throws, side effects) drift most and matter most.

For the **PR description**, check each concrete claim against
`gh pr diff <number>`, the PR's own diff, not local commits:

- the files, components or endpoints it says changed
- "no behaviour change", "backwards compatible", "no migration"
- test claims ("added tests for X")
- numbers (limits, timeouts, counts)
- issue or story keys and linked issues
- "follow-up in …" notes that the branch has since done itself

A claim about something the diff no longer contains is stale, and so is a
significant change the body never mentions.

**Don't flag:**
- style or wording you'd merely write differently
- TODOs whose TODO is still open
- comments that are vague but not false
- history written as history ("previously we…", "was changed in #812 because…")

A report full of nitpicks buries the one comment that will mislead the next
person. When unsure whether something is false, say so and give it a lower
rank rather than leaving it out.

### 3. Report

Rank the findings: stale first, then incomplete. Within each group, put the
ones most likely to mislead first (contracts and public docs ahead of inline asides).

    ## Drift check: <repo> @ <branch> vs <base>

    ### Stale (N)
    1. **service/src/billing/Charge.cs:42** (comment)
       Claims: retries 3 times with exponential backoff.
       Reality: `RetryPolicy.Default` is now 5 attempts, fixed 2s delay (Charge.cs:57, changed in this branch).
       Fix: `// Retries up to 5 times with a fixed 2s delay (RetryPolicy.Default).`

    ### Incomplete (N)
    …

    ### PR #884 description
    - "No API changes": false, `GET /api/watch` gained `?include=` (WatchController.cs:31).
    - Doesn't mention the new `WATCH_BATCH_SIZE` env var.

    Checked: 23 comments, 4 docs, PR body. Clean: 19.

Every finding needs **file:line for the claim and file:line for the evidence**.
A finding with no evidence is a guess, so either drop it or label it as "unsure".

### 4. Offer fixes

After the report, ask which findings to fix (all / by number / none). Then:

- **Comments and docs:** edit them in place. Match the surrounding style, and
  rewrite the claim to be true rather than deleting it, unless the whole
  comment has no purpose anymore. Don't commit unless asked.
- **PR description:** write the full new body to a file in the scratchpad, show
  the diff of old vs new body, and only then run `gh pr edit <N> --body-file <file>`.
  Editing the PR is visible to others, so it needs its own explicit yes, even
  if the code fixes were approved. Keep the author's structure and wording
  wherever it's still true.
