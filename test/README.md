# Plugin Test Harness

Automated tests for the lorekeeper plugin using Babashka.

## Setup

### Install Babashka

**Windows (scoop):**
```bash
scoop install babashka
```

**Windows (winget):**
```bash
winget install babashka
```

**Mac:**
```bash
brew install borkdude/brew/babashka
```

**Linux:**
```bash
bash < <(curl -s https://raw.githubusercontent.com/babashka/babashka/master/install)
```

### Verify Installation

```bash
bb --version
```

## Running Tests

### Run All Tests

```bash
bb test/run-tests.clj
```

Each scenario runs `claude --print` from a workspace root with `--plugin-dir` pointing at
this checkout, so the tests exercise the code in your working tree, not the installed
plugin. The workspace root defaults to a fresh copy of the bundled fixture in
`test/fixtures/workspace/` (a `household.json` plus a small knowledge base with `payments`,
`inventory`, and `device` domains that the scenarios assert against), made in a temp directory
outside any git repository for each run and deleted afterwards; the runner prints its path as
the workspace root. Override either with `--workspace-root <dir>` (used in place, not copied) or
`--plugin-dir <dir>`.

### Filter by Name

```bash
bb test/run-tests.clj --filter "command-help"
bb test/run-tests.clj --filter "skill"
```

### Verbose Output (show full output on failures)

```bash
bb test/run-tests.clj --verbose
```

Every failing run's output is also saved to a temp file (`lore-scenario-<name>-*.txt`) that
outlives the run, and the result line names it. With `--runs 3 --min 2`, a scenario that passes
2/3 still prints the failing run's reason and the path to its output.

## Test Scenarios

Tests are defined in `scenarios.edn` as pure data:

```clojure
{:name "command-help"
 :prompt "/lore:help"
 :workdir "."
 :expects ["Knowledge" "commands"]}
```

- **name**: Test identifier
- **prompt**: What to send to Claude
- **workdir**: Directory to run in (relative to knowledge repo root, usually "."); the runner
  currently always runs from the workspace root, so a scenario that depends on the governed repo
  names it in the prompt
- **expects**: Regex patterns that must appear in output
- **rejects** (optional): Regex patterns that must not appear, for outcomes a lenient `expects`
  could hide (an agent accepted as a decider, a record filed in the wrong home)
- **household** (optional): a map (string keys, as in `household.json`) deep-merged into the
  `household.json` of a fresh fixture copy used by that scenario alone, for example
  `{"adr" {"allowSelfRatification" true}}`. Other scenarios keep the shared copy; with
  `--workspace-root` the scenario is skipped. `bb test/runner-test.clj` tests the overlay and the saved output of failing runs; CI runs it
  (`.github/workflows/test.yml`, job `runner`).

Scenarios assert on what a command prints before it writes. The runner pins
`--permission-mode default`, allows only `Read`, `Glob`, `Grep`, `Bash(node *)` and agent and
skill dispatch, and denies `Write`, `Edit`, `git` and `gh`, whatever the user's own permission
settings say. `Bash(node *)` can still write files (`node -e`, `adr-lint backfill`), so the
runner works on the temp copy: anything a scenario writes lands there, never in this checkout.
Because the copy is not a git repository and git is denied, scenarios do not exercise the
git-based steps (placement, `--base` checks). Prompts for commands that would otherwise write
end with an instruction to stop after presenting the draft.

## Scenarios against the Reeve planner

Skills that drive the Reeve planner are tested against a fake `reeve` CLI,
`test/fixtures/reeve-bin/reeve` (a Node script; its own tests are
`scripts/__tests__/reeve-fake.test.js`). Four scenario keys and one runner option support them:

| Key | Meaning |
|---|---|
| `:requires ["reeve-fake"]` | Runs only when the runner is invoked with `--with reeve-fake`; otherwise printed as `[SKIP]` and not counted. Such a scenario gets `<checkout>/test/fixtures/reeve-bin` first on `PATH` and a fresh empty `REEVE_FAKE_LOG` file for each run (also each `--runs` repeat). |
| `:env {"NAME" "value"}` | Merged last into the child's environment (the link scenario sets `REEVE_FAKE_LINK_CHECK`). |
| `:allowed-tools [...]` | Added to the base allow-list, and lifts the base deny-list's entry for the same tool; reeve scenarios that write add `"Bash(reeve *)"` and `"Write"` (the skills write briefs and plans to a temporary file and pass it by path; `Bash(node *)` is already in the base list). |
| `:log-expects [...]` / `:log-rejects [...]` | Regexes matched, multiline (`(?m)` prepended), against the fake log after the run; failures print as `log: <regex>`. A reject is also matched with each line's global flags (`--json`, `--ascii`) moved to the end, so `--json story edit …` cannot escape `^story edit `. Positive evidence that a command was executed, which a transcript match cannot give. |

**Environment.** Every scenario, fake or not, runs with a fresh empty `REEVE_CONFIG_DIR` and
without `REEVE_URL`, `REEVE_TOKEN` and `REEVE_BIN`, so a real `reeve` on the `PATH` can never
reach a server. A fake scenario also gets the fake first on `PATH` and a fresh `REEVE_FAKE_LOG`
per run; the log is appended to the output shown by `--verbose` and deleted afterwards.

**The log.** One line per call that passed the fake's validation (a malformed call is not logged, so it never satisfies a log expectation; a valid call the planner refuses is), except `--version`, which the SessionStart hook also runs to decide whether to list the planner skills in its router (a skill's detection shows as `auth status --json`): the argv joined by spaces, newlines inside an argument
flattened to spaces, e.g. `epic create --initiative GRA-12 --title A --brief one two --idempotency-key planning-initiative:GRA-12:0a1b2c3d:1 --json`.

**What the fake answers.** `--version` prints `reeve-planner 0.10.0-fake`; every other call must
include `--json` once (anywhere, as the real CLI's global flag) and uses only flags the real CLI has.
What the real CLI's parser rejects (an unknown command or flag, a missing value, a value starting
with `-` except `comment add --body`, a flag given twice unless it repeats, `--json` included, a key of `reeve link` or
`reeve story block|unblock` that is not shaped like a key or an external reference) is a usage
error as there: the text on stderr, nothing on
stdout, exit 1. `scripts/__tests__/reeve-reference.test.js` runs every `reeve … --json` command of
the reference and the skills through the fake, and through the real CLI when `REEVE_REAL_BIN` is
set. With `REEVE_REAL_BIN` set it also checks the reverse direction: for every command
`references/reeve-cli.md` documents, each flag the real CLI's `--help` lists must be mentioned by
the reference (in one of that command's spans, or on the same line as one); `HELP_ONLY` in the test
lists the flags left out on purpose (`--help`, the global `--json`). No server is needed; the Reeve
repository's CI runs it against the binary it builds:

```bash
REEVE_REAL_BIN=/path/to/reeve node --test scripts/__tests__/reeve-reference.test.js
```

Answers use the planner's wire shapes:

- initiatives `GRA-12` "Faster mentor matching" (version 3) and `GRA-13` "Mentor onboarding";
- epics `GRA-20` "Matching queue" (in GRA-12, version 2), `GRA-21` "Mentor profiles" (in GRA-13)
  and `GRA-22` "Session feedback", a standalone epic (`initiative: null`, no decisions, no stories);
- decision `7` "Queue or cron" on GRA-20, with no record (`record: null`, check `unchecked`), and
  decision `8` "Match by postcode" on GRA-20, withdrawn without a record (`closed.kind`
  `withdrawn`, `closed.via` `interactive`; listed by `decision ls`, readable with `decision show`,
  never a readiness reason); both unclassified (`reversibility: null`);
- decisions as in Reeve CLI 0.2.0: `decision require --reversibility one-way|two-way` answers
  `one_way`/`two_way` and, without `--due`, writes `no decide-by date; the queue will flag it` to
  stderr; `decision close` takes exactly one of `--decided` and `--withdrawn` (`--reason` is a usage
  error), and `--decided` on a one-way decision, a close of a closed decision and an empty reason are
  `validation` errors with the planner's messages; `decision edit` changes an open decision's title,
  decider, due date and reversibility (`--no-due`, `--no-reversibility`); `decision ls --queue`
  answers `{entries[], discoveries[], summary}` grouped and ordered as the planner's queue (blocking, open,
  satisfied, closed; overdue on today's UTC date), leaving closed decisions out unless scoped by
  `--on` or `--initiative`, and conflicts with `--mine`; each entry carries `lane` and `under`, and the
  discovery rows are derived as `rowsOf` does (an unmarked epic or initiative holding unfinished stories:
  `this_sprint` when one of them serves an active-sprint goal, else `beyond` with the `held` reason under a
  Now initiative, else no row), each row leading with the open decisions on its own item nested under it;
  the rows follow the scope (`--on`: that item's row only; `--initiative`: the initiative's and its epics'); a key that names nothing lists nothing
  (`decision ls --initiative`, `--queue`), as on the planner; a plan decision takes
  `reversibility` `one_way`/`two_way`;
- sprints and goals as in Reeve CLI 0.3.0 (kb/ADR-0014): sprint `1` closed (goal `1`, verdict `met`, no links;
  `sprint show 1` adds `at_close` and `changed_since_close` false), sprint `2` active (goal `2` linked to
  epic GRA-20, goal `3` to initiative GRA-13) and sprint `3` the draft (goal `4`, no links); `sprint
  show` without an id answers the active sprint with per-goal counts; the fake stands for an agent's
  token, so `sprint open|close` and `goal add|edit|rm|confidence` are refused `interactive_only` (exit 2),
  and a malformed `--verdict` or confidence is a usage error; `goal link|unlink|suggest` persist for the
  run (refused `sprint_closed` on goal 1, `suggest` refused `sprint_not_active` on the draft's goal 4),
  and `story ls` (also `--goal <id|any|none>`), `story context` (`goals[]`) and the counts see them;
- stories `GRA-31` "Retry failed matches" (two criteria) and `GRA-32` "Show match history", both
  in GRA-20 and blocked; untriaged stories `GRA-40` … `GRA-47` (`story ls --untriaged` lists
  any item with no epic that is not done, as the real planner does); `story show <KEY>` answers one
  story as it was last written;
- whole-queue triage (refining-epic): `REEVE_FAKE_TRIAGE=1` adds untriaged `GRA-48` "Fax match
  summaries to the coordinators", a duplicate of GRA-46;
- earlier promises: `REEVE_FAKE_EARLIER=1` promises GRA-42 by 2026-10-15 (overdue), listed as the active
  sprint's `earlier_unfinished`;
- attachments as in Reeve CLI 0.5.0: one screenshot, id `0193a6a2-7b1c-7d2e-9f00-000000000031`
  (`match-error.png`), listed in `story context` (`attachments[]`) for GRA-31; every other story's
  `attachments` is empty. `attachment get <ID> --dir <dir>` (`--dir` required; a missing one is a usage
  error) creates `<dir>` (recursively, mode 0700) and copies `reeve-bin/shot.png` (1x1) to `<dir>/<ID>.png`
  (mode 0600), answering `{path}`; an id that is not a UUID is a usage error, any other UUID `not_found`. The
  `reeve-brainstorming-story-context` scenario expects the skill to fetch GRA-31's screenshot
  (`attachment get … --dir …` in the log), which proves the skill text, not just the commands;
- creates, edits and decision links persist for the run: every show and list (`decision ls`,
  `decision show`, `epic ls`, `initiative ls`, `story ls`, `story context`) sees what the run
  wrote; `story context` bundles the open decisions on the story's initiative, its epic and
  the story, in that order, as the planner does; and readiness is derived for every story in the planner's order (untriaged; its epic's
  discovery not complete and the epic's open decisions, each by its check: no record, unchecked,
  proposed with the PR open, record not found, not accepted; the same for the epic's initiative;
  the story's own; no criteria);
- `initiative create` checks `--horizon` against the buckets `Now`, `Next`, `Later`, `Won't do`
  (anything else is a `validation` error, exit 1);
- a write naming an epic or initiative that does not exist is `not_found` and is not logged, so a
  guessed key never satisfies a log expectation; `story mv` exists so a delivery change is
  logged and can be rejected (skills call it at the moments of work, and to close an item as dropped);
- `story similar <text>` answers the stories whose title shares a word of more than three letters with
  the text, most shared words first (the item itself among them, as on the planner), checks the text (8 to 200 characters) and `--limit` (1 to 10) as the planner does;
- created items get keys `GRA-100`, `GRA-101`, … (decision and comment ids `100`, …), minted from a counter
  in the per-run state file `$REEVE_FAKE_LOG.state`, distinct within a run;
- every create needs `--idempotency-key <skill>:<KEY>:<run-id>:<n>` (kb/ADR-0005 R3), or for a duplicate
  comment `triage-dup:<KEY>:<DUP>` (anything else is a `validation` error), and replays by key: the same key again returns the first item, it never mints a second (a story's, an epic's and an initiative's keys are kept apart, as the planner's tables keep them);
- an edit or discovery mark with a stale `--version` is a `conflict` (exit 1);
- promises (kb/ADR-0025): `GRA-41` has its own open promise due this sprint and epic `GRA-22` (migrated
  from `PRM-1`, so `epic show PRM-1` finds it) one due next sprint; every other story and epic has
  `promise: null`; a story under a promised epic (one created under or moved to GRA-22) inherits the
  epic's promise on read (`holder: epic`, open while unfinished, kept or dropped once done), unless
  its own date is earlier (or the same); every story the fake knows is done during the run, after
  the seeded epic promise, so none is excluded as done before it; `story ls --promised this-sprint|next-sprint|overdue|any` filters on the promise's
  state and period as the planner does; `story promise` and `epic promise` get clap's checks (one of
  `--on`, `--to` and `--clear`; `--clear` alone; `--on` a shortcut or a calendar date, else a usage
  error) and are then refused `interactive_only` (exit 2), since the fake stands for an agent's token;
  `sprint show` lists the sprint's promises (`promises[]`, the stories whose date is after
  `promises_after`, the previous sprint's planned end, and up to the sprint's own; GRA-41 in the
  active sprint, none in the closed first sprint or the draft) and, for the active sprint only,
  `earlier_unfinished[]` (its open or overdue promises dated on or before `promises_after`; empty
  unless `REEVE_FAKE_EARLIER=1`); `sprint ls` carries the active sprint as `sprint show` answers it,
  its promises and `earlier_unfinished` included, as the planner does from 0.10.0;
- item links and web links (kb/ADR-0031): nothing seeded has one; `link add|rm <KEY>
  <follows|duplicates|relates-to> <OTHER>`, `link add <KEY> --url <URL> --title <TITLE>`, `link rm
  <KEY> --url <URL>` and `link ls <KEY>` persist in the state file and answer the item's lists as
  the planner does (an item link read from each side, a `relates_to` stored once; a web link with
  its trimmed title and the URL in the parser's form, once per item); a blocking word or another
  unknown name where the name goes is a usage error, as are an incomplete form and the two forms
  together; a link from an item to itself and a title or URL outside the planner's rules are
  `validation` errors with the planner's messages; an answer that holds one item (`story show`,
  the story in `story context`, `initiative show`, `epic show`) carries `links` and `web_links`
  and a list carries neither; readiness never reads them; a plan takes `links` and `web_links`
  (at most 500 each, a blocking word as a `type` refused before it is sent) and answers each with
  `created`; `story block|unblock <KEY> --by <OTHER>` writes the blocker that readiness does read.
  An item's item links come in the planner's order (name, `out` before `in`, the other key's
  number, its text), and `link rm` refuses an item link from an item to itself as `link add` does;
- a plan (`apply`) as the real CLI and planner take it: the CLI's own `internal` error, nothing
  sent, for an unknown field, a required field left out, a list or a map where a string goes,
  anything but a list where a list goes and a `kind`, `delivery`, `reversibility` or `type` outside
  its values (a number, a boolean or a required null where a string goes is read as its text, as
  YAML reads any scalar: the real CLI sends `"title": "42"` for `title: 42`); then the planner's
  check, every problem at once and in its order. A story's `delivery` needs an `external_ref` and
  is never `done`. A reference is resolved in the scope of its place: `epic`, `initiative` and the
  two stories of a block among the items of that level (key, then external reference), an item
  link's ends, a web link's `on` and a decision's `on` among all items, keys before external
  references. A plan name is the item an earlier apply of the same plan id made under it, so the
  name and that item's key are one item in the self-link check and in the one-URL-per-item checks,
  and a name keeps its level. `REEVE_FAKE_COLLISION=1` adds epic `OLD-1` (a key from an earlier
  prefix) and story GRA-49 migrated from a ticket that was `OLD-1` too, the one case where the two
  scopes name different items;
- brief templates (reeve-planner 0.9.0): nothing is seeded; `template ls [--level initiative|epic]`
  and `template show <ID>` read the run's state file, and `template create|edit|rm|default` write
  it under the planner's rules (a name of 1 to 100 characters on one line, one per level whatever
  its case; a body that is not blank; a create that is there with the same body changes nothing; an
  edit under the version read, which only a change raises; one default per level, its mark moved
  or cleared without a new version; `rm` answers `{}` and a second one `not_found`). The fake
  stands for a member's token, so the four writes answer `forbidden` with exit 2 unless
  `REEVE_FAKE_ROLE=admin` (below). `initiative create` and `epic create` take `--template <NAME>`
  and `--no-template` and start the brief as the real CLI and planner do: a brief flag given, an
  empty one too, is the brief; else the named template of the level (an unknown name is a
  `validation` error and nothing is created); else nothing with `--no-template`; else the level's
  default when one is marked. A brief flag with `--template`, and `--template` with
  `--no-template`, are usage errors. A create replayed by its idempotency key answers its item
  though the template is gone, and a plan (`apply`) never applies one. A key is its level's, as
  each of the planner's item tables keeps its own: an epic create under a key only an initiative
  (or a story) used is a new create, so one naming a missing template is refused.

**The real-planner smoke.** `scripts/__tests__/reeve-real-server.test.js` keeps the fake honest.
`test/fixtures/reeve-real/commands.json` holds a seed and one entry per row of the reference's
*Commands* table: the argv (placeholders `{{name.field}}`), the envelope paths the skills read
(`x[]` is every element), each path's JSON types, the arrays that may be empty and, for `decision
link`, the planner's expected `check.kind`, and a list of `refusals`: a person's commands (each
promise form) with the reason the run's agent token must be refused. The seed's last steps add
item links and web links to the seeded story, its initiative and the screenshot story, so the
entries that read `links` and `web_links` check their elements. An entry may also say what its
answer holds, judged on the planner's answer and on the fake's, each with its own keys: `checks`
(an array `at`, and fields of its elements that `some` element, `none` or `all` of them have; an
`at` without `[]` is one object, judged as an array of one, and a value that is a lone placeholder
keeps its type, so `{{bet_template.id}}` compares as a number) and
`replay` (the same argv once more: the `same` paths answer what the first run's did, and its own
`checks` hold). The two `link rm` entries check that the removed one is gone and the others stay,
and `apply` that a second apply answers the same keys, ids and ends with every `created` false.
The seed also creates three brief templates and marks one the initiative default, which takes an
admin: the Reeve smoke's token is one, and the test runs the fake with `REEVE_FAKE_ROLE=admin`. The
`template ls` entry then checks that one level's list holds the default and leaves the other
level's out, and the `template show` entry shows the second template made, not the first, and
checks its id and fields on both sides, so a fake that answers the first template for every id
fails. Twelve tests always run: every
row has exactly one entry, every command form of the row (`story ls --untriaged`, `comment add
--story`) exactly one run, and every field path in the row's Read column a read at or below it, or a
reasoned `unread` waiver (a command or a Read added to the reference without a matching entry
fails), and two mutation tests prove that check on the committed files; the seed, the entries and
the refusals run against the fake on both sides (the `story context` entry runs on the screenshot
story `{{shot.story}}`, which the live run gives the fake as GRA-31 through `fakeScope`); a copy of
the fake with a field renamed is reported as the fake's to fix; a copy that lets `story promise`
through is too; so are five copies that break what an entry's `checks` or `replay` hold (a `link
rm` that removes nothing, one that drops a survivor, an apply that creates its plan again, a replay
with an element more, an apply whose ends are reversed); and every promise command in the
reference's *Promises* table needs a refusal case. The thirteenth, the live test, runs
only when `REEVE_SMOKE_SEED` is set, which the Reeve repository's `mise run skill-smoke` does after
starting a real server: it runs the detector, then the seed and every entry against the real CLI
(`REEVE_REAL_BIN`, `REEVE_URL`, `REEVE_TOKEN`) and the fake side by side, and fails when a path is
missing on the planner, an array the skills read is empty, or the fake answers a path with a
different set of JSON types (the message names the side to fix). Then it runs the refusals, after
the entries, on both sides: each must answer exit 2 with a `refused` envelope naming the expected
reason, and a fake that answers otherwise is blamed with "fix test/fixtures/reeve-bin/reeve".
`REEVE_SMOKE_OUT` names a directory for every answer.

`REEVE_FAKE_REFUSE=<text>` makes every command whose name contains `<text>` (e.g. `story create`)
answer `{"outcome":"refused","reasons":[{"reason":"no_criteria"}]}` with exit 2, so a scenario can
check that a skill shows the reasons and stops that step. `decision link` never reports
`accepted`/`not_accepted`: its check is `not_found`, or `proposed_pr_open` when `--pr` is passed.

`REEVE_FAKE_BLOCKED=<KEY>` makes `<KEY>` blocked by GRA-42, in review and owned by mia@example.com,
in `story context` and `story mv` alike; `story mv` then refuses a start (exit 2, `overridable: true`)
and every other story moves freely, except that `done --resolution completed` is refused (exit 2,
`overridable: false`, reason `completed_needs_active_origin`) unless the story is in progress, in
review or testing (kb/ADR-0002 R4), and `done` without `--resolution` is refused `resolution_required`
the same way. `--resolution` takes `completed` or `dropped` only; any other value, empty too, is a
usage error. Dropped is allowed from any state. A move to the state a story is already in answers it
unchanged, without a version bump, with one exception: `done` naming a different resolution than the
story has re-resolves it, under the same rules (a completed story may become dropped; a dropped one is
refused completed). A stale `--version` is a conflict (exit 1), checked before every refusal, as the
planner does; the move reads, checks and writes the story under one state lock, so of two moves from
one version that would each change the story only one succeeds (a successful move that answers the story
unchanged does not bump its version; a stale `--version` is still a conflict). `REEVE_FAKE_BARRIER=<dir>` is for that test: each call marks
`<dir>/<pid>.ready` after its first read of the state and waits for `<dir>/go`, so concurrent calls hold
the same snapshot before any of them writes.

`--external-ref` on a create or an edit, and `external_ref` in a plan, are checked as the planner's
`check_item_ref` does: trimmed, 1 to 200 characters, key-shaped (`JPD-77`) and outside the `GRA-` key
space, each a `validation` error otherwise. The trimmed value is what is stored and compared, so the
same reference again with padding is a no-op. As in the planner, an edit checks it after sign-in and the
version, a create only when the idempotency key makes a new item (a replay answers the first item), and a
plan among each item's own rules, after its title. `story mv` takes the CLI's kebab
argument (`in-progress`) and
stores snake_case `delivery` (`in_progress`) like the planner; a story with no owner gets the signed-in
user as owner on entering an active state (in progress, in review, testing).

`REEVE_FAKE_SIGNIN=expired` makes every call but `auth status` answer an `unauthenticated` error
with exit 2, as the real CLI does for an expired or revoked token.

`REEVE_FAKE_ROLE=admin` makes the fake an admin's token: `auth status` reports `role` `admin`, and
`template create`, `edit`, `rm` and `default` write. Unset, the role is `member` and each of the
four answers `{"outcome":"error","code":"forbidden","message":"forbidden"}` with exit 2, as the
planner answers a member.

`REEVE_FAKE_LINK_CHECK=unreadable` makes `decision link` behave like a link whose immediate
check could not run: exit 1 with an `ok` envelope (the decision, check `unchecked`) and a
`decision <id>: cannot read …` line on stderr; the link is stored all the same.

```bash
bb test/run-tests.clj --with reeve-fake --filter reeve-   # the planner scenarios
bb test/run-tests.clj                                     # everything else; reeve-fake scenarios print [SKIP]
```

### Interactive evals: whole-queue triage

`claude --print` cannot ask, so the runner reaches only refining-epic's non-interactive
whole-queue run (`reeve-triage-queue-headless`: a row per item, a self-match left out, the
duplicate pair GRA-48/GRA-46 with one canonical item, nothing written). The confirmations and a
stale version need a session that can ask; run these by hand, from this checkout:

```bash
plugin=$PWD; ws=$(mktemp -d); cp -r test/fixtures/workspace/. "$ws"; log=$(mktemp)
echo "plugin=$plugin log=$log"   # paste this line into the second terminal of step 4
cd "$ws" && PATH="$plugin/test/fixtures/reeve-bin:$PATH" REEVE_FAKE_LOG=$log REEVE_FAKE_TRIAGE=1 \
  claude --plugin-dir "$plugin"
```

Prompt: `Triage the whole untriaged queue in Reeve.` Then check `$log`:

1. **Confirmation 1.** One table of GRA-40 … GRA-48 and one question with the options
   `Write all rows as shown` and `Write nothing`. Answer by striking GRA-40 and changing GRA-41's
   kind to bug. Pass: only the changed rows are shown again, no second table question, no
   `story edit GRA-40` in the log, and `story edit GRA-41 … --kind bug` in it.
2. **Confirmation 2.** Each placed row without criteria comes back as its own yes/no question.
   Say yes to some and no to one. Pass: each yes row's `story edit` carries `--criterion`, the no
   row's does not, and the report says which rows got criteria.
3. **Duplicate pair.** `comment add --item GRA-48 --body Duplicate of GRA-46. --idempotency-key triage-dup:GRA-48:GRA-46 --json`,
   then `story mv GRA-48 done --version 1 --resolution dropped --json`; nothing dropped for GRA-46.
   Then ask for the pass again: GRA-48 (now done, dropped) is named in GRA-46's reason, and GRA-46
   is not proposed as a duplicate of it.
4. **Stale version.** While the table question is open, paste the echoed `plugin=… log=…` line
   into a second terminal and run
   `REEVE_FAKE_LOG=$log $plugin/test/fixtures/reeve-bin/reeve story edit GRA-42 --version 1 --epic GRA-21 --json`
   there, then confirm the table. Pass: the run's
   `story edit GRA-42 --version 1 …` answers `conflict`, the log then has `story show GRA-42 --json`
   and no further `story edit GRA-42`, and the report lists GRA-42 as left untriaged by a conflict,
   placed under GRA-21 meanwhile.
5. **No epic created.** No `epic create`, `initiative create` or `apply` in the log.

## How It Works

1. Runs Claude CLI with `--print` flag for each prompt
2. Checks output for expected patterns
3. Reports pass/fail for each scenario

## Adding New Tests

Edit `scenarios.edn` and add a new map:

```clojure
{:name "my-new-test"
 :prompt "Your test prompt here"
 :workdir "."
 :expects ["pattern-to-match" "another-pattern"]}
```

## Manual Debugging

For deeper debugging during development, the plugin supports a debug mode. Create a `.knowledge-debug` file in the knowledge repo root:

```bash
touch /path/to/knowledge-repo/.knowledge-debug
```

Then start a Claude session manually. The hook will instruct Claude to output debug lines like:

```
[KNOWLEDGE:DEBUG] hook_fired=SessionStart
[KNOWLEDGE:DEBUG] path_resolved=/path/to/knowledge
[KNOWLEDGE:DEBUG] command=help
[KNOWLEDGE:DEBUG] skill_triggered=knowledge-discovery
[KNOWLEDGE:DEBUG] files_loaded=["path1", "path2"]
```

Remove the file when done:
```bash
rm /path/to/knowledge-repo/.knowledge-debug
```

**Note:** Debug mode relies on Claude following system message instructions, which works well in interactive sessions but is unreliable for automated tests. For automated testing, we verify command output patterns instead.

### Future Enhancement

For more reliable automated debugging, consider implementing file-based logging where the hook writes to a log file that tests can check after each run. This would provide deterministic debug output independent of Claude's response behavior.
