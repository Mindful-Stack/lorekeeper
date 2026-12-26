# The Reeve planner CLI — what skills may call

Skills copy commands from this file, never from memory. Every flag below exists in the
`reeve-planner` CLI: `scripts/__tests__/reeve-reference.test.js` parses every command here with the
real binary when `REEVE_REAL_BIN` is set, and fails when that binary's `--help` lists a flag this
file does not mention for a command it documents.

## Detection and the binary

Skills reach the planner only through this CLI, never through MCP. Never add a planner's `/mcp`
address as an MCP server in Claude Code, Codex or another tool on the person's computer: the
planner refuses tools that run there (kb/ADR-0029), and no admin can enable them; its MCP endpoint
is for hosted chat apps. When the planner is absent or not signed in and the user wants to use it,
send them to `<planner url>/cli/README.md` (or the planner's **Install the CLI** page): install the
CLI, then, for an agent, an automation token in `REEVE_TOKEN` with the planner's address in
`REEVE_URL`. Never ask the user to paste a token into the conversation.

Run `node <plugin-root>/scripts/reeve-detect.js` once per skill invocation. It prints
`{"present", "signed_in", "url", "email", "bin", "run_id", "update_offered", "reason"}` and always
exits 0. Use the planner only when `present` and `signed_in` are both true; otherwise behave exactly
as without it. `update_offered` true means the planner offers a CLI build other than this one: see
*Updating the CLI*.

The binary is `${REEVE_BIN:-reeve}`, the one the detector checked; the detector prints it as `bin`.
Write that value as the command's first word (it is `reeve` unless `REEVE_BIN` is set), never the
`${…}` expression: permission rules such as `Bash(reeve *)` match the literal word. Below, `reeve`
stands for it.

This file describes `reeve-planner` 0.2.0 or later (`reeve --version`). An older CLI answers
`--reversibility`, `--decided`, `--withdrawn` and `--queue` with a usage error: tell the user to
update the CLI, and never fall back to `decision close --reason`, which 0.2.0 no longer has.
Sprints and goals (`reeve sprint`, `reeve goal`, `story ls --goal`, `goals` in story context) need
`reeve-planner` 0.3.0 or later: an older CLI answers them with a usage error (an unrecognized
subcommand or flag), so tell the user to update the CLI and go on without goals.
`story similar` and the any-kind untriaged filter (an item of any kind with no epic) need
`reeve-planner` 0.4.0 or later (kb/ADR-0018): an older CLI answers `story similar`
with a usage error, so tell the user to update the CLI and go on without the duplicate check.
Promises (`story promise`, `epic promise`, `story ls --promised`) need `reeve-planner` 0.5.0 or
later and a planner with kb/ADR-0025: an older CLI answers them with a usage error (tell the user to
update the CLI and go on without promises). A CLI older than 0.5.0 also cannot read a decision queue
that has a promise reason, so `decision ls --queue` fails on it once any story is promised: when a
queue read fails on a CLI older than 0.5.0, tell the user to update the CLI. An older planner
ignores `--promised` and lists unfiltered, and sends no promises, so every row's `story.promise` is
null: a row from `--promised` whose `story.promise` is null means the filter was ignored; say so,
and go on without promises.
`attachments` in story context and `reeve attachment get` need `reeve-planner` 0.6.0 or later; an
older CLI's story context has no `attachments`, and an older server lists none (`attachments` is empty).
`blocked_by`'s `delivery` and `owner`, and owner-scoped blocking (kb/ADR-0027), need `reeve-planner`
0.7.0 or later and a planner running it: an older CLI drops the two fields from its output, and an
older planner judges every unfinished blocker as blocking. Without `delivery`, word the reason as
*Wording the planner's answers* says and go on.
Item links and web links (`reeve link`, `links` and `web_links` in a plan and on an item) need
`reeve-planner` 0.8.0 or later and a planner running it (kb/ADR-0031): an older CLI answers
`reeve link` with a usage error (an unrecognized subcommand), refuses a plan that has `links` or
`web_links` before sending it (an `internal` error naming the field) and drops both lists from an
item's answer: tell the user to update the CLI and go on without them. An older planner answers
`reeve link` with a `not_found` error (exit 1) and a plan in which `links` or `web_links` holds at
least one entry with a `validation` error naming the unknown field, nothing written, and its items
carry neither list: say that the planner has no item links or web links yet, and go on without
them. A `not_found` from `reeve link` when every key the command names was read by another command
of this run means the planner is older, not that an item is missing; to tell, run
`reeve link ls <KEY> --json` on a key just read: `not_found` there means the planner has no item
links.
Brief templates (`reeve template`, and `--template` and `--no-template` on `initiative create` and
`epic create`) need `reeve-planner` 0.9.0 or later and a planner running it: an older CLI answers
`reeve template` and the two flags with a usage error (an unrecognized subcommand, an unexpected
argument), and a create it sends without a brief starts empty even where a default is marked: tell
the user to update the CLI and go on without brief templates. An older planner answers every
`reeve template` with a `not_found` error (exit 1) and ignores what the two flags ask for: a create
with `--template` answers `ok` with an empty brief, whatever name it gave. So before a create with
`--template`, run `reeve template ls --json`: `not_found` there means the planner has no brief
templates; say so, and go on without them (see *Brief templates*).
The decision queue's lanes and discovery rows (`lane` and `under` on each entry, and `value.discoveries[]`: see *The
decision queue*) need `reeve-planner` 0.8.0 or later, against a server that sends them: the CLI re-serialises what it
reads, so an older CLI drops them, and from an older planner every entry reads `lane` `open` and `under` null and
`discoveries` is empty; read such a queue as its entries alone, in the order given. The active sprint's earlier
unfinished promises (`earlier_unfinished` in `sprint show` and on `sprint ls`'s active sprint) and the active sprint's
promises on `sprint ls` need `reeve-planner` 0.10.0 or later, against a server that sends them: an older CLI drops
`earlier_unfinished`; against an older planner it is empty and `sprint ls`'s active sprint lists no promises (read them
from `sprint show`).
Closing an epic (`epic close`, `epic reopen`, `epic ls --all` and `closed` on an epic: see *Closing an epic*) needs a
CLI built with reeve#120 or later (still `reeve-planner` 0.10.0) and a planner running it. An older CLI answers
`epic close` and `epic reopen` with a usage error (an unrecognized subcommand) and drops `closed` from every epic it
prints: an epic answer without `closed` comes from such a CLI, and the epic's status is then unknown. Establish it
with `reeve epic ls --json`, which lists open epics only from a planner that closes epics (and every epic from one that
cannot): the epic is open only when that list holds its key. When it is not listed, or the list fails, treat it as
closed: do not refine it, reuse it or write to it, and tell the user to update the CLI. It answers `epic ls … --all` with a usage error (an unexpected argument): run the same read again
without `--all`, say that closed epics cannot be shown until the CLI is updated (*Updating the CLI*), and go on with
the open ones. It also cannot read the planner's `epic_closed` or `epic_has_open_stories` refusals: a story create, a
story edit or an apply that a closed epic refuses answers
`{"outcome":"error","code":"internal","message":"unknown variant `epic_closed`, expected one of …"}`, exit 1. Then
the epic may be closed: write nothing more to it, and tell the user to update the CLI. An older planner has no
`closed` field (this CLI then prints `closed` null on every epic), lists every epic whatever `--all` says, and answers
`epic close` and `epic reopen` with a `not_found` error (exit 1) for an epic that `epic show` just read: say that the
planner cannot close epics yet, and go on.

## Updating the CLI

The planner serves its own build of the CLI (kb/ADR-0030). When the CLI's build differs from the
one the server offers, every command still prints its usual output, envelope and exit status, and
then one line on standard error that starts with `note: this reeve is build`, such as
`note: this reeve is build 9f8e7d6, the server offers 1a2b3c4 — run reeve update between commands`.
The detector reports the same thing as `"update_offered":true` (from `cli.current` and `cli.server`
in `reeve auth status --json`). Neither changes the step: handle the envelope as usual.

When you see either one, update the CLI (kb/ADR-0030 R8):

- **At most once per session.** If this session already ran `reeve update`, under any skill, do not
  run it again.
- **Only between two planner commands.** Let the command that printed the notice finish and handle
  its envelope first. Never run the update while another `reeve` command is running, and never in
  the same batch of parallel tool calls as one.
- Run it with no other argument:

```
reeve update --json
```

It needs no sign-in and changes nothing but the binary, so `bin` stays the same.

| Envelope | Do |
|---|---|
| `{"outcome":"ok","value":{"from":…,"to":…,"updated":true}}` | say in your output (to the user, when one is present) that you updated the reeve CLI from build `from` to build `to` (their first seven characters), and continue with the next command |
| `{"outcome":"ok","value":{…,"updated":false}}` | the builds already match: say nothing and continue |
| `{"outcome":"error",…}`, with or without a `reason` (`not_distributed`, `checksum_mismatch`, `cannot_replace`) | do not retry and do not update again this session: show the message, which says how to update, and continue with the CLI you have |

If the notice appears again after a successful update in the same session, do not update again: say
once that the CLI still differs from the build the server offers, tell the user to update it by hand
with `curl -q --proto '=https' --tlsv1.2 -fsS <url>/cli/install.sh | sh` (Linux, macOS) or, in
PowerShell, `[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; irm <url>/cli/install.ps1 | iex`
(Windows), `<url>` the detector's `url`, and continue with the CLI you have. Never set `REEVE_UPDATE_NOTICE=0`
yourself to silence the notice; a user who has set it sees no notice, and that is their choice.

A CLI without `reeve update` (one built before kb/ADR-0030) never shows the notice and reports no
`cli` builds, so this section never applies to it.

## Arguments

Put `--json` on every command, as the last argument (the real CLI takes it anywhere; these
examples end with it). The CLI's other global flag, `--ascii`, only changes text output (each key's
level glyph, such as `◆` for an initiative, becomes `[I]`), so the skills never pass it.

**Markdown goes through a file.** A brief or a story description is Markdown: write it to a file
and pass the file, `--brief-file <brief file>` or `--description-file <description file>`, in
place of `--brief` or `--description`. The CLI sends the file's contents unchanged, with no shell
quoting in between, so headings (`## Vision`), apostrophes, backticks and a line starting with `-`
are all safe. Write the file with the Write tool, never with a heredoc or `echo` in the Bash
command (a heredoc carrying Markdown meets the permission check below), at an absolute path in a
temporary directory: the session's scratchpad directory when it has one, else `/tmp`, named for
the run and the item (`/tmp/reeve-<run_id>/GRA-12-brief.md`). `-` in place of the path reads
standard input, for a script that pipes the text in.

```
reeve epic create --initiative GRA-12 --title 'Matching queue' --brief-file /tmp/reeve-0a1b2c3d/matching-queue-brief.md --idempotency-key planning-initiative:GRA-12:0a1b2c3d:1 --json
```

**Other values are one line, inline.** A title, a criterion, a comment body or a reason is one
single-quoted argument on one line, `'\''` for an apostrophe, with no backticks and no `$(`. No
value starts with `-` (the real CLI reads it as a flag; only `comment add --body` accepts one):
open a title or criterion with a word, not a bullet. `story similar` takes the title as written, so
skip the duplicate check for a title that starts with `-`. `--brief <md>` and `--description <text>`
inline (*Other flags*) are for one line of plain text under these same rules; anything longer goes
through the file.

Claude Code's permission check cannot inspect ANSI-C quoting (`$'…'`) and refuses a quoted
newline followed by `#`, indented or not; either one turns an allowed `Bash(reeve *)` call into a
permission prompt, and into a refusal when nobody can answer it (`claude --print`, CI). That is why
a multi-line value never goes inline.

## Envelope and exit status

Branch on the envelope on stdout, `outcome` first; the exit status alone does not tell a refusal
from a sign-in error.

| Envelope | Exit | Do |
|---|---|---|
| `{"outcome":"ok","value":…}` | 0 | proceed; read the field named below |
| `{"outcome":"refused","reasons":[…]}` | 2 | show the reasons (worded as below) and stop that step |
| `{"outcome":"error","code":"unauthenticated"` or `"forbidden"`, …`}` | 2 | stop the run: say the message and tell the user to run `reeve auth login` |
| `{"outcome":"error","code":"…","message":"…"}`, any other code | 1 | show code and message and stop that step |

Exceptions: `code: conflict` (the `--version` is stale; the envelope carries `current`, the item's
version to re-read from, so read it instead of parsing the message; `-1` means the planner gave up on
a concurrent update, so re-read the item for its version) — re-read the item, fold what changed into
your text (a teammate's edit is kept, never overwritten), show it, and retry once with the new
`version`, except where a skill says a conflict is reported, not retried. When the item re-read is an epic, judge
it as *Closing an epic* says before the retry: a closed epic (or one whose status cannot be established) is not
retried, and a skill that stops on a closed epic stops there. Exit status stays 1. `code: rate_limited` (the planner answered HTTP 429; the envelope carries
`retry_after_secs` when the server sent a Retry-After, and text output says to retry after N
seconds) — wait that many seconds (a few seconds when none is given), then run the SAME command
again, with the SAME `--idempotency-key` for a create: a create retried with its key answers the
same item, never a duplicate (an `apply` retried with the same plan file and `id` likewise). Retry at most twice; then show the code and message and stop that
step. `decision link` — see its section. `code: forbidden` from `reeve template create`, `edit`,
`rm` or `default` means the signed-in user is not an admin, not that the sign-in failed: do not
stop the run or send the user to `reeve auth login` (*Brief templates*). A usage error (an unknown flag, a value starting with
`-`) prints the CLI's usage text on stderr and no envelope (stdout is empty), exit 1: fix the
command, never retry it as it was.

From reeve#120 on, the CLI reads a refusal or readiness reason newer than itself as `unknown`
(`{"reason":"unknown"}` with `--json`; "a reason this CLI does not know; update the CLI (`reeve update`)" in text):
show those words, tell the user to update the CLI (*Updating the CLI*), and stop that step. An older CLI fails on
such a reason instead, with an `internal` error naming the "unknown variant" (see the version notes at the top).

## Confirmation

Show each write (the command and the text it carries) before running it.

- **Content the request supplies** (titles, criteria, a decider, a due date, a home the user
  named, an answer): the request is the confirmation for that write; do not ask again.
- **Content you composed** (a rewritten brief, a new epic or initiative with its title, brief and
  horizon, a home you chose for a story): show it and write it only on a confirmation for that
  write. A blanket "I confirm every write" does not cover it. In a session that cannot ask, write
  it only when the request names that write ("write the brief from these answers", "place the
  untriaged stories" while refining a named epic, "create the new epic for GRA-43"); otherwise
  leave it as a proposal and list it in the report.
- **Whole-queue triage** (refining-epic, a request to triage the whole untriaged queue): confirmed
  as that skill's *Whole-queue triage* says.
- **A question nobody can answer.** In a session that cannot ask, a question the request does not
  answer stops the run with the line `Stopped: missing <what>.`, on its own line; nothing after it
  is written. Never fill the gap yourself (a decider, a due date, a repository name).

## Idempotency keys

Every create passes `--idempotency-key <skill>:<KEY>:<run-id>:<n>`: the skill's name, the key of
the item the run works on (an item key, or a decision id for a run that works on one decision),
the detector's `run_id`, and the ordinal of this create in the run (1, 2, …, across every create
of the run). A skill called by another (recording-decisions from a planning skill) uses the
caller's skill name, `<KEY>`, `run_id` and next `<n>`. A retry within the run reuses its key; a new
run never reuses an old one, so only reading first keeps it from duplicating an earlier run's
items; never derive a key from a title. A plan's `id` (*Plans*) is built the same way and takes the next `<n>`. Print the run id in the report.

One exception: the comment that marks a duplicate, `Duplicate of <DUP>.` on item `<KEY>`, takes
`--idempotency-key triage-dup:<KEY>:<DUP>`, the key the planner's web triage page sends too.

## Commands

| Command | Read |
|---|---|
| `reeve initiative show <KEY> --json` | `value.brief`, `.horizon`, `.owner` (null = none), `.target_month` (a month such as 2027-03, null = none), `.external_ref` (null = none), `.discovery_complete` (null = not complete), `.version`, `.links[]`, `.web_links[]` (its item links and web links, as `reeve link ls` answers them; see *Item links and web links*) |
| `reeve initiative ls --json` | `value[]`: `key`, `title`, `horizon` |
| `reeve search <text> --json` | `value[]`: `key`, `item` (initiative, epic or story), `kind` (null = not a story), `title`, `matched[]` (which of title, brief, description and external_ref contain the text); newest first, at most 50, empty when nothing matches |
| `reeve initiative create --title <title> --horizon <bucket> --brief-file <brief file> [--owner <email>] [--target-month <YYYY-MM>] --idempotency-key <key> --json` | `value.key`, `value.version`; a bucket the planner does not have is a `validation` error; the brief file is the brief, so no brief template is applied (see *Brief templates*) |
| `reeve initiative edit <KEY> [--brief-file <brief file>] [--owner <email>] [--target-month <YYYY-MM>] --version <n> --json` | `value.version` |
| `reeve initiative discovery <KEY> --complete --version <n> --json` | `value.discovery_complete` |
| `reeve epic show <KEY> --json` | `value.brief`, `.initiative`, `.discovery_complete`, `.promise` (null = none): `{fact, due, past}` (see *Promises*), `.closed` (null = open): `{at, by, resolution, merged_into}` (see *Closing an epic*), `.version`, `.links[]`, `.web_links[]` (its item links and web links, as `reeve link ls` answers them) |
| `reeve epic ls [--initiative <KEY>] --json` | `value[]`: `key`, `title`, `initiative`, `closed` (null, as every epic listed is open); open epics only, a closed one left out (see *Closing an epic*) |
| `reeve epic ls [--initiative <KEY>] --all --json` | `value[]`: `key`, `title`, `initiative`, `closed` (null = open); open and closed epics (see *Closing an epic*) |
| `reeve epic create --initiative <KEY> --title <title> --brief-file <brief file> --idempotency-key <key> --json` | `value.key`, `value.version`; the brief file is the brief, so no brief template is applied (see *Brief templates*) |
| `reeve epic edit <KEY> --brief-file <brief file> --version <n> --json` | `value.version` |
| `reeve epic discovery <KEY> --complete --version <n> --json` | `value.discovery_complete` |
| `reeve epic close <KEY> --resolution completed\|dropped --json` | `value.epic.key`, `.version`, `.closed`: `{at, by, resolution, merged_into}`; `value.moved[]`, empty; refused while the epic holds a story that is not done, and once it is closed another way; closing it again the same way changes nothing (see *Closing an epic*) |
| `reeve epic close <KEY> --resolution merged --into <EPIC> [--move-stories] --json` | `value.epic.key`, `.version`, `.closed`: `{at, by, resolution, merged_into}` (its merged_into is the --into epic); `value.moved[]`, the stories not done that --move-stories moved into the --into epic (empty without it, or when there were none); refused as the other close is (see *Closing an epic*) |
| `reeve epic reopen <KEY> --json` | `value.closed` (null), `.version`; reopening an open epic changes nothing (see *Closing an epic*) |
| `reeve initiative findings <KEY> --json` / `reeve epic findings <KEY> --json` | `value[]`, `.finding`; empty when there are none (see *Findings*) |
| `reeve story show <KEY> --json` | `value.key`, `.title`, `.kind`, `.epic` (null = untriaged), `.delivery`, `.owner` (null = none), `.criteria[]` (each `{text, done}`), `.version`, `.links[]` (each `{type, direction, label, item: {key, level, title}}`) and `.web_links[]` (each `{id, title, url}`), both empty when there are none (see *Item links and web links*) |
| `reeve story ls --epic <KEY> --json` / `reeve story ls --untriaged --json` | `value[]`: `{story, readiness: {ready, reasons[]}}`; `story.key`, `.title`, `.kind`, `.delivery`, `.owner` (null = none), `.criteria[]`, `.version`. Untriaged: an item of any kind with no epic that is not done (kb/ADR-0018); it is not ready until placed or closed |
| `reeve story similar <text> [--limit <n>] --json` | `value[]`: `{key, kind, title, epic, delivery, resolution}`, open stories and recently done ones with a like title (the text is 8 to 200 characters, the limit 1 to 10 with default 5; otherwise a validation error, exit 1); run it before filing or placing an item, to catch a duplicate |
| `reeve story mv <KEY> <delivery> [--version <n>] [--resolution completed\|dropped] --json` | `value.delivery` (todo, in_progress, in_review, testing or done), `.resolution`, `.owner`; moving to done needs a resolution; --override is a person's (interactive tokens only), never passed by a skill. Skills move a story at the moments of work (*Moving stories*) and to close an item as dropped (a won't-do or duplicate) |
| `reeve story create --epic <KEY> --title <title> --kind story\|bug\|chore --criterion <text> [--criterion <text> …] [--owner <email>] --idempotency-key <key> --json` | `value.key`; an owner who is not an allowed user is a `validation` error; a closed epic is refused (see *Closing an epic*) |
| `reeve story edit <KEY> --version <n> [--epic <KEY>] [--kind story\|bug\|chore] [--owner <email>] --json` | `value.version`; an owner who is not an allowed user is a `validation` error; moving the story into a closed epic is refused (see *Closing an epic*) |
| `reeve apply <plan file> --json` | `value.items[]`: `name`, `item`, `key`, `created`; `value.decisions[]`: `name`, `id`, `created`; `value.blocks[]`: `story`, `blocked_by`, `created`; `value.links[]`: `from`, `from_level`, `type`, `to`, `to_level`, `created`; `value.web_links[]`: `on`, `level`, `id`, `title`, `url`, `created` (see *Plans*) |
| `reeve story context <KEY> --json` | `value`: `{story, epic, initiative, required_decisions[], blockers[], comments[], readiness}`; `value.goals[]`: `{goal, starts_on, ends_on, via}`, the active sprint's goals the story serves (empty when none; see *Sprints and goals*); `value.attachments[]`: `id`, `owner.item` (story, epic or initiative), `filename`; the story's screenshots (its comments' included), then its epic's and initiative's (empty when none); `value.story.links[]`: `{type, direction, label, item: {key, level, title}}` and `value.story.web_links[]`: `{id, title, url}`, the story's own item links and web links (empty when none; the epic and initiative in this answer carry neither: see *Item links and web links*) |
| `reeve attachment get <ID> --dir <dir> --json` | `value.path`, the downloaded image (named by the id with a png, jpg or webp extension, in the --dir directory, which is created if missing) |
| `reeve decision ls --on <KEY> --json` | `value[]`: `id`, `on`, `on_type` (initiative, epic or story: the level of the item it is on), `title`, `decider`, `due`, `reversibility` (one_way or two_way; null = unclassified, treated as two-way), `record` (null = no record), `pr_url`, `check.kind`, `closed` (null, or `{at, by, reason, kind, via}`); closed decisions are listed too |
| `reeve decision show <id> --json` | `value`: one decision, the same fields |
| `reeve decision ls --initiative <KEY> --json` | `value[]`: `id`, `on`, `on_type`, `title`, `decider`, `reversibility`, `record` (null = no record), `check.kind`, `closed` (null = not closed); every decision on the initiative, on its epics and on their stories, closed ones too |
| `reeve decision ls --queue [--on <KEY>] --json` | `value.entries[]`: `decision` (one decision, the fields of decision show), `group` (blocking, open, satisfied or closed), `lane`, `under` (null, or the key of the discovery row it sits under), `needed_in_reason`, `blocks[]` `{key, title}`; `value.discoveries[]`: `key`, `level`, `title`, `also`, `lane`, `needed_in_reason`, `at`, `under_way[].key`, `.title`, `blocks[]` `{key, title}`; `value.summary`: `open`, `blocking`, `blocked_stories`, `overdue` (see *The decision queue*) |
| `reeve decision require --on <KEY> --title <title> --decider <email> --reversibility one-way\|two-way [--due YYYY-MM-DD] --idempotency-key <key> --json` | `value.id` |
| `reeve decision link <id> --record <qualified id> --repo <repo> --path <path in repo> --pr <url> --household <dir> --json` | `value.check.kind` |
| `reeve decision close <id> --decided <text> --json` / `reeve decision close <id> --withdrawn <text> --json` | `value.closed.reason`, `.kind` (decided or withdrawn), `.via` (interactive or automation: the token that closed it), `.at`, `.by`; see *Closing a decision* |
| `reeve comment add --item <KEY> --body <text> --idempotency-key <key> --json` (or `--decision <id>`) | `value[]`, the thread |
| `reeve comment ls --item <KEY> --json` (or `--decision <id>`) | `value[]`: `id`, `author`, `body`, `at`; oldest first, empty when there are none; the text form prints one-level threads, each comment as time, author, an (agent) mark when an agent wrote it, #id and body, replies indented; that #id is what --reply and --split-from take (*Other flags*) |
| `reeve sprint show --json` | `value.sprint`: `{id, state, starts_on, ends_on, goals[]: {id, outcome, check, owner, notes, confidence, suggested_confidence, version, links[]}}`; `value.counts`: `{goals[]: {goal_id, completed, in_flight, in_review, todo, blocked_decisions}, completed, upkeep_completed}`; `value.promises[]`: `{key, title, on, to, holder, epic_key, state, done_on, days}`, the stories promised by a date in the sprint's range, and `value.promises_after` (the range starts the day after it; null = every date up to the sprint's end), and `value.earlier_unfinished[]`, the active sprint's earlier promises still unfinished (open or overdue, dated on or before `value.promises_after`), each with the fields of `value.promises[]`, empty for a draft and a closed sprint (see *Promises*); the active sprint, else the draft (see *Sprints and goals*) |
| `reeve sprint ls --json` | `value.active` (null = no active sprint; else the active sprint as sprint show answers it), with `value.active.promises[]`, `.promises_after` and `.earlier_unfinished[]` as sprint show has them (see *Promises*), `value.draft` (null = none), `value.closed[]`: `id`, `starts_on`, `ends_on`, `goals[].verdict`; closed sprints newest first |
| `reeve sprint show <id> --json` | `value.sprint`, `value.counts`, `value.promises[]`, `value.promises_after` and `value.earlier_unfinished[]` as above, and for a closed sprint `value.sprint.goals[].verdict` (met, partly_met or missed), `.verdict_note`, `value.at_close` (`{goals[], completed, upkeep_completed}`, its counts when it closed) and `value.changed_since_close` (true when a number now differs from at close) |
| `reeve story ls --goal <id\|any\|none> --json` | `value[]`: `{story, readiness}`, as for the other story lists; `story.goals[]` `{id, outcome, via}` (via story, epic or initiative) |
| `reeve story ls --promised this-sprint\|next-sprint\|overdue\|any --json` | `value[]`: `{story, readiness}`, as for the other story lists; `story.promise` (null = no promise): `{own, epic, on, holder, state, due, days}` (see *Promises*) |
| `reeve goal link <id> <KEY> [<KEY> …] --json` | `value.links[]` (every key linked to the goal), `value.version` |
| `reeve goal unlink <id> <KEY> [<KEY> …] --json` | `value.links[]` |
| `reeve goal suggest <id> on_track\|at_risk\|off_track [<note>] --json` | `value.suggested_confidence`, `.suggested_note`, `.suggested_at`, `.suggested_by` |
| `reeve link ls <KEY> --json` | `value.links[]`: `{type, direction, label, item: {key, level, title}}`, the item's item links, each read from its side; `value.web_links[]`: `{id, title, url}`, its web links, oldest first; both empty when there are none (see *Item links and web links*) |
| `reeve link add <KEY> follows\|duplicates\|relates-to <OTHER> --json` | `value[]`: `{type, direction, label, item: {key, level, title}}`, the item links of the first item after the add; informational, never a blocker |
| `reeve link rm <KEY> follows\|duplicates\|relates-to <OTHER> --json` | `value[]`: `{type, direction, label, item: {key, level, title}}`, the item links the first item has left (empty when none); the item link is named as it was added (`relates-to`: either item first) |
| `reeve link add <KEY> --url <url> --title <title> --json` | `value[]`: `{id, title, url}`, the item's web links after the add, oldest first |
| `reeve link rm <KEY> --url <url> --json` | `value[]`: `{id, title, url}`, the web links the item has left (empty when none) |
| `reeve template ls [--level initiative\|epic] --json` | `value[]`: `id`, `level` (initiative or epic), `name`, `body` (the Markdown text), `is_default` (true on at most one template of a level), `version`; the planner's brief templates, or one level's, initiative templates first and then by name; empty when there are none. No skill reads them yet (see *Brief templates*) |
| `reeve template show <id> --json` | `value`: one brief template, the same fields |

`decision require` without `--due` writes `no decide-by date; the queue will flag it` to stderr,
also with `--json`; the envelope is `ok` and the exit status 0. It is a reminder, not an error: pass
`--due` only with a date the user gave, never one you chose to silence it.

An initiative's owner is an email and its target month is `YYYY-MM` (`2027-03`); pass either on
create or edit only with a value the user gave (rule *The user decides* in each skill), and leave a
flag out to keep what is there. On an initiative edit `--no-owner` and `--no-target-month` clear them
(each in place of its setter, never with it), only when the user asks. A story's owner is likewise an email the user gave, and must be an
allowed user of the planner: any other is a `validation` error (show it; never retry with another
address). Pass `--owner` only when the user names who owns the story; `--no-owner` clears it, only
when the user asks.

**Search before creating** an initiative or an epic: `reeve search <text> --json` with the words
its title would use (several words are searched as one phrase, case-insensitive) finds initiatives,
epics and stories whose title, brief or description, or external reference contains them. A hit
that covers what you were about to create is reused (say which key); show the hits you judged
not to cover it. Run one or two searches, never one per word. A hit carries no `closed`: read an epic
hit with `reeve epic show <KEY> --json` before reusing it, and never reuse a closed one, nor one whose
answer has no `closed` and that `reeve epic ls --json` does not list (see *Closing an epic*).

`--item` names an initiative, an epic or a story by its key (a key says what it is); a decision,
being numbered rather than keyed, takes `--decision <id>`. `--story <KEY>` is an older alias of
`--item <KEY>`: write `--item`.

No command lists the planner's configured repositories or horizon buckets (they are in
`GET /api/v1/config`, which the CLI does not expose): ask for them, or take them from the request.

## Moving stories

A story moves when its work happens, by its owner or the agent working for them (kb/ADR-0028). A
skill moves it because it just did the work the move records; nothing moves a story from a pull
request's status on its own (kb/ADR-0002 R4).

| Moment | Command |
|---|---|
| Work on a story starts | `reeve story mv <KEY> in-progress --version <n> --json` |
| The pull request that completes it is ready for review (opened as ready, or marked ready) | `reeve story mv <KEY> in-review --version <n> --json`, for each key in its `## Stories` |
| That pull request merges into the default branch | `reeve story mv <KEY> testing --version <n> --json`, for each key in its `## Stories` |
| Its acceptance criteria are verified on the merged code | `reeve story mv <KEY> done --resolution completed --version <n> --json`; failed: `reeve story mv <KEY> in-progress --version <n> --json` |

Use the planner only when the detector (*Detection*) printed `present` and `signed_in`; its `email`
is the signed-in user. Without them, make no moves and say nothing about them (kb/ADR-0005 R1).

**Read before moving.** `reeve story context <KEY> --json` gives `value.story.delivery`, `.owner`
and `.version`; every move passes that `.version` as `--version <n>`, so a story changed meanwhile
(moved to done by someone else, say) conflicts instead of being dragged back. Order: `todo`, `in_progress`, `in_review`, `testing`, `done`. The command arguments are
written with a hyphen (`in-progress`, `in-review`), the stored `delivery` with an underscore
(`in_progress`, `in_review`). A story already at or past the target is left where it is and
reported as "already <delivery>, left as it is", with a space ("already in review"); so a repeated
step (a resumed plan, a second advance) changes nothing. The one move back is a failed verification.

**A story behind its moment** (in todo when its pull request merges, say): report it, then make the
move. The planner gates entry into active work from todo, so this move can be refused like a start.

**Someone else's story.** When `.owner` is set and differs from the detector's `email` (compared
case-insensitively), do not move it (start, in review, testing or done) unless the owner has agreed:
ask the user "GRA-596 is owned by mia@…: has mia agreed that you move it to in progress?" and go on
only on a yes. Never reassign it (`--owner`) unless the user says to. An
unowned story becomes the mover's when it enters any active state (in progress, in review,
testing); never pass `--owner` for that.

**Refused** (exit 2, `outcome: refused`): on a start, stop work on that story; on a move after the
work (todo to testing at a merge, say), report it and leave the story where it is. Report each
reason in the *Wording the planner's answers* table's words. When the refusal's `overridable` is
true (read the field), also give the override a person could run themselves:
`reeve story mv <KEY> <state> --override '<reason>'`, with the state the move was to. A skill never
passes `--override` and never works around a refusal (for example by starting another story that
builds on the same code). A blocker in progress or in review owned by the signed-in user does not
block that user's own dependents; one owned by someone else does until it merges. A list judges an
unowned dependent without a mover, so it can read blocked while its blocker's owner may still start
it: the move is the test, not a readiness check beforehand. Assigning a run of stories to one owner
when it is refined, when the user names that owner, keeps them visible as ready to that owner.

**Version conflict** (`code: conflict`): read the story again and retry once.

### A pull request's `## Stories`

Whoever opens a pull request writes the section: exactly the stories whose implementation merging
it completes, one per line, or `No stories.`

```markdown
## Stories
- GRA-596
- GRA-597
```

A pull request that does part of a story's work does not list it; the story stays in progress until
the pull request that completes it. A missing or empty section moves nothing: ask the person which
stories it completes and write the section first. The branch shows which story a pull request
belongs to, not that it completes it. Branches keep their type prefix and start the last segment
with the main story's key in lower case (`feat/gra-596-new-structure-shell`), so the planner shows
the pull request on that story.

## Closing an epic

An epic whose work is finished, given up or folded into another is closed, never deleted: it leaves `epic ls` (and
the board and the planner's pickers) and keeps its stories, decisions and history, and `epic show`, `search` and
`story context` still find it. A skill closes or reopens an epic only when the user asks for it (rule *The user
decides* in each skill), with the resolution the user gave, and confirms first (*Confirmation*).

- **Resolution.** `--resolution completed` (its work is finished), `dropped` (given up) or `merged` (its work went
  into another epic, named by `--into <EPIC>`). `merged` without `--into`, and `--move-stories` without `--into`,
  are usage errors (exit 1, nothing sent). `--into` with `completed` or `dropped` is the CLI's own error, nothing
  sent: `{"outcome":"error","code":"internal","message":"--into names the epic a merged epic went into: use it with
  --resolution merged"}`, exit 1. A merge into itself is a `validation` error. Fix the command; never retry it as it
  was.
- **Open stories.** Only an epic whose stories are all done closes. Otherwise the close is refused
  `epic_has_open_stories`, naming them: show them, and finish, drop or move them only as the user says, then close
  again. A merge given `--move-stories` moves its stories that are not done into the `--into` epic instead and closes;
  `value.moved[]` names them. Done stories stay in the closed epic.
- **Repeats.** Closing an epic again the same way (the same resolution and `--into`) answers it unchanged, so a retry
  is safe. Closing it another way is refused `epic_closed`: it has to be reopened first, which is the user's call. A
  merge into a closed epic is refused `epic_closed`, naming that epic. A close and a reopen raise the epic's
  `version`, so an `epic edit` holding the version read before them is a `conflict`: re-read the epic and retry.
- **Reopening.** `reeve epic reopen <KEY> --json` clears `closed` and lists the epic again; reopening an open epic
  changes nothing. Stories a merge moved stay where they went.
- **A closed epic takes no story.** `story create --epic` naming it, and `story edit --epic` moving a story into it,
  are refused `epic_closed`; a story already in it stays editable. A create replayed by its idempotency key answers
  the story it made, and an edit under a stale `--version` is a `conflict` first. Place the work in an open epic from
  `epic ls`, or ask the user whether to reopen the closed one.
- **Plans.** `reeve apply` refuses a plan in which a story names an epic that is closed: `epic_closed` (exit 2),
  after the plan's `validation` check. Usually nothing is written, but an epic that closes while the plan is being
  written refuses its story mid-plan, after earlier items were written, and the envelope does not tell the two
  apart. So report the plan as possibly partly written, keep its id, ask the user for an open epic for that story
  (or whether to reopen the closed one), correct the plan, and apply it again under the same id: what is there is
  answered `created` false. A story an earlier apply of the same plan id already made is skipped, so a retry
  resumes (*Plans*).
- **Reading closed epics.** `epic ls` lists open epics only, and so does the planner's MCP `list_epics`;
  `epic ls --all` lists closed ones too, each with `closed` set. A closed epic is never a place to put work: list one
  only as context, worded as *Wording the planner's answers* says. `closed.by` is the closer's email address; once
  that person is erased (kb/ADR-0019) it holds a placeholder such as `erased-1@erased.invalid`, never null: show it
  as given, and never name or contact anyone from it. An epic answer without `closed` (an older CLI) is
  open only when `reeve epic ls --json` lists it (see the version notes at the top). The guard holds on every read of
  the epic, the re-read after a `conflict` included: an epic that closed since the first read stops the work there.

Neither refusal can be overridden (`overridable` is false): never retry with `--override`. An older CLI cannot read
either one (see the version notes at the top).

**Refusals** (exit 2), worded as:

| `reason` | Words |
|---|---|
| `epic_has_open_stories` (with `stories`) | the epic has open stories: <stories>; finish or drop them, or merge with --resolution merged --into <EPIC> --move-stories |
| `epic_closed` (with `epic`) | epic <epic> is closed; reopen it first. From `reeve apply`: a plan story names a closed epic; the plan may be partly written, so it is applied again under the same id once corrected |

## Other flags

The commands above are what the skills run. The real CLI takes these flags too; use one only when
the user asks for what it does, with the command written as shown.

| Command | What it does |
|---|---|
| `reeve initiative edit <KEY> --version <n> [--title <title>] [--horizon <bucket>] --json` | renames the initiative or moves it to another horizon bucket (a bucket the planner does not have is a `validation` error) |
| `reeve initiative discovery <KEY> --reopen --version <n> --json` / `reeve epic discovery <KEY> --reopen --version <n> --json` | reopens discovery that was marked complete |
| `reeve epic edit <KEY> --version <n> [--title <title>] [--initiative <KEY>] --json` | renames the epic or moves it to another initiative; `--no-initiative` in place of `--initiative` detaches it (a standalone epic) |
| `reeve story ls [--owner <email>] [--delivery <delivery>] [--label <label>] [--ready] [--mine] [--text <text>] [--kind story\|bug\|chore] [--initiative <KEY>] [--urgent] [--open] [--sort rank\|relevance] [--limit <n>] [--offset <n>] --json` | filters the list (every flag given must hold): owner, delivery state (`todo`, `in-progress`, `in-review`, `testing`, `done`), label, `--ready` (ready stories still in todo), `--mine` (owned by the signed-in user; a refused token answers the `unauthenticated` or `forbidden` envelope, exit 2, as any call does), `--text` (title, description or external reference contains the text, any case, 1 to 200 characters; a key-shaped text such as `12`, `#12` or `GRA-12` also finds that key), `--kind`, `--initiative` (stories in that initiative's epics, by key or external reference; one that names nothing lists nothing), `--urgent` (only stories shown urgent), `--open` (no done stories), `--sort relevance` (needs `--text`, else a `validation` error, exit 1: the story whose key or external reference equals the text first, then title matches, then the rest; `rank`, the default, is the backlog order). A planner server without kb/ADR-0021 ignores `--text`, `--kind`, `--initiative`, `--urgent`, `--open` and `--sort` and lists unfiltered. `--limit <n>` (1 to 100) answers one page: at most that many stories, cut after the filters, in the list's order; `--offset <n>` (only with `--limit`) skips that many first. The envelope is the same, so a page of exactly the limit means there may be more: ask for the next page, the offset raised by the limit, while a page holds exactly the limit, and stop at any other length (a page past the end is empty). A planner server without paging ignores `--limit` and `--offset` and answers the whole list every time: a page longer than the limit is that whole list. A limit outside 1 to 100, or `--offset` without `--limit`, is a `validation` error, exit 1 |
| `reeve story create --epic <KEY> --title <title> --kind story --description-file <description file> --label <label> --criterion <text> --idempotency-key <key> --json` | a story with a longer description (Markdown, through a file as *Arguments* says) and labels (`--label` repeats, one per label) |
| `reeve story edit <KEY> --version <n> [--title <title>] [--criterion <text> …] [--rank <n>] --json` | renames the story, replaces ALL its criteria (one `--criterion` each; a criterion unchanged at the same position keeps its done flag) or sets its rank; `--no-epic` in place of `--epic` detaches it (it becomes untriaged) |
| `reeve story edit <KEY> --version <n> [--description-file <description file>] [--add-label <label> …] [--remove-label <label> …] --json` | replaces the whole description (through a file), or adds and removes labels (each repeats; a label the story already has is kept once) |
| `reeve initiative create --title <title> --horizon <bucket> --brief <md> --idempotency-key <key> --json` / `reeve initiative edit <KEY> --brief <md> --version <n> --json` / `reeve epic create --initiative <KEY> --title <title> --brief <md> --idempotency-key <key> --json` / `reeve epic edit <KEY> --brief <md> --version <n> --json` | a one-line brief inline, in place of `--brief-file` (one line, single-quoted, as *Arguments* says) |
| `reeve story create --epic <KEY> --title <title> --kind story --description <text> --idempotency-key <key> --json` / `reeve story edit <KEY> --version <n> --description <text> --json` | a one-line description inline, in place of `--description-file` |
| `reeve initiative create --title <title> --horizon <bucket> --template <template name> --idempotency-key <key> --json` / `reeve epic create --initiative <KEY> --title <title> --template <template name> --idempotency-key <key> --json` | starts the brief from the planner's brief template of that level with that name, in place of a brief (`--template` with `--brief` or `--brief-file` is a usage error); a name the level has no template for is a `validation` error and nothing is created; `value.brief` is the brief the item got (see *Brief templates*) |
| `reeve initiative create --title <title> --horizon <bucket> --no-template --idempotency-key <key> --json` / `reeve epic create --initiative <KEY> --title <title> --no-template --idempotency-key <key> --json` | starts the brief empty: with neither a brief nor `--template`, a create starts from the level's default brief template when an admin has marked one, and `--no-template` asks for none |
| `reeve story edit <KEY> --version <n> --no-owner --json` | clears the story's owner (`--no-owner` in place of `--owner`) |
| `reeve initiative edit <KEY> --version <n> --no-owner --no-target-month --json` | clears the initiative's owner and target month (each in place of its setter; either alone is allowed) |
| `reeve story block <KEY> --by <OTHER> --json` / `reeve story unblock <KEY> --by <OTHER> --json` | records that story `<OTHER>` blocks story `<KEY>`, or takes that back: the blocker is the one relation between items that holds a story back (kb/ADR-0027; an item link never does, see *Item links and web links*). Both are stories (any other item is `not_found`); `value` is empty, and the story's `blocked_by[]` (`reeve story show <KEY> --json`) lists its blockers. Blocking what is blocked, or unblocking what is not, changes nothing |
| `reeve comment add --item <KEY> --body <text> --reply <id> --idempotency-key <key> --json` | answers in an existing thread: `<id>` is the `#id` of the thread's first comment, as `comment ls` prints it. Use it to answer a comment, not to start a new one; the reply must be on the same item as the thread (else a `validation` error) |
| `reeve comment add --item <KEY> --body <text> --split-from <id> --idempotency-key <key> --json` | starts a new thread here that continues from comment `<id>`, which may be on any item. Use it when the conversation moves to another item; it cannot be combined with `--reply` |
| `reeve comment add --item <KEY> --body <text> --no-agent --idempotency-key <key> --json` | does not send the local agent session. Without it the CLI sends the session of the coding agent in the current herdr pane, if there is one, and only the comment's author can read that session. Use `--no-agent` when the comment is the person's own words, not the agent's |
| `reeve comment add --item <KEY> --body <text> --mention <email> --idempotency-key <key> --json` | names a person in the comment (an allowed user's email, else a `validation` error); repeat `--mention` for more. A mention only names; it does not wait on anyone |
| `reeve comment add --item <KEY> --body <text> --ask <email> --idempotency-key <key> --json` | asks a person a question: the comment becomes an ask, and each person asked is waited on until one answers. Repeat `--ask` for more. Ask only when the user wants an answer from that person |
| `reeve comment add --item <KEY> --body <text> --reply <thread id> --answers <ask id> --idempotency-key <key> --json` | answers the ask `<ask id>` (its comment id); `--answers` needs `--reply` on the ask's thread (`<thread id>`, the `#id` of the thread's first comment). Only a person asked answers, and the first answer closes the ask: a second, or one on an ask already answered or withdrawn, is a `validation` error. The person asked must be signed in interactively: their automation token is refused even with `--no-agent`, and a comment carrying an agent's session is refused, so a person typing in an agent's pane adds `--no-agent`. A skill never answers an ask on its own |
| `reeve ask withdraw <id> --json` | withdraws the open ask `<id>` (its comment id, as `comment ls` prints it): the asker's own, or any as an admin. `value` is empty. An ask already answered or withdrawn is refused with the server's message, which a retry whose first response was lost also gets |
| `reeve waiting --json`, or `reeve waiting --on <email> --json` | the open asks that wait on a person, the caller by default (`--on` names another): `value[]`: `ask` (the ask's comment id), `thread_id`, `on_item` (a key, else null), `on_decision` (an id, else null), `asked_by`, `at`, `excerpt` (the ask's first 200 characters), `waiting_on[]` (everyone the ask is still waiting on). The text form prints `#<ask> <item key or decision #id> <asked_by> <time> (thread #<thread>): <excerpt> -> <whom>` |
| `reeve decision ls --mine --json` | the decisions the signed-in user is the decider of (a refused token answers as for `story ls --mine`; not with `--queue`, a usage error) |
| `reeve decision edit <id> --version <n> [--title <title>] [--decider <email>] [--due YYYY-MM-DD] [--reversibility one-way\|two-way] --json` | changes an open decision's title, decider, due date or reversibility (at least one of them; `--no-due` and `--no-reversibility` clear, each in place of its setter); a closed decision is a `validation` error, a stale `--version` a `conflict`. The record is changed with `decision link`, never here |

## Plans: reeve apply

`reeve apply <plan file> --json` creates initiatives, epics, stories, required decisions,
blockers, item links and web links in one request. A run that creates two or more items sends
them as one plan: the planner's edge rate-limits more than 5 API POSTs in 10 seconds, so a run of
single creates is answered `rate_limited` part-way. A run that creates exactly one item uses that
item's single create (*Commands*).

Write the plan as JSON to a file with the Write tool, as a brief is (*Arguments*); `-` in place of
the path reads standard input. The CLI also reads YAML; the skills write JSON.

```json
{
  "id": "refining-epic:GRA-20:0a1b2c3d:3",
  "initiatives": [{"name": "billing", "title": "Employer billing", "horizon": "Later", "brief": "## Vision\n\nEmployers pay for the programme.", "owner": "dan@example.com", "target_month": "2027-03"}],
  "epics": [{"name": "invoices", "title": "Invoices", "initiative": "billing", "brief": "Invoice employers monthly."}],
  "stories": [
    {"name": "send-invoice", "title": "Send a monthly invoice", "kind": "story", "epic": "invoices", "criteria": ["An invoice is sent on the first working day", "It lists every session of the month"]},
    {"name": "retry-match", "title": "Retry failed matches", "epic": "GRA-20", "description": "## Why\n\nCoordinators retry by hand today.", "criteria": ["A failed match is retried"], "labels": ["matching"]}
  ],
  "decisions": [{"name": "provider", "on": "invoices", "title": "Which invoicing provider", "decider": "dan@example.com", "reversibility": "one_way", "due": "2026-11-15"}],
  "blocks": [{"story": "send-invoice", "blocked_by": "GRA-31"}],
  "links": [{"from": "send-invoice", "type": "follows", "to": "retry-match"}, {"from": "invoices", "type": "relates_to", "to": "GRA-12"}],
  "web_links": [{"on": "billing", "title": "Billing scenario", "url": "https://example.com/wiki/billing-scenario"}]
}
```

- **Fields.** Every list is optional. An initiative has `name`, `title`, `horizon`, and optionally
  `brief`, `target_month`, `owner`, `external_ref`; an epic `name`, `title`, and optionally
  `initiative`, `brief`, `external_ref`; a story `name`, `title`, and optionally `criteria` and
  `labels` (each a list; a story without `criteria` is not ready: `no_criteria`), `kind` (a story
  when left out), `epic`, `description`, `external_ref`, `delivery` (below); a decision `name`,
  `on`, `title`, `decider`, and optionally `reversibility` (`one_way` or `two_way`, with an
  underscore as on the wire, where the CLI flag says `one-way`) and `due` (`YYYY-MM-DD`); a block
  `story` and `blocked_by` (`blocked_by` blocks `story`); an item link `from`, `type` and `to`
  (`from` follows, duplicates or relates to `to`:
  `{"from": "step-2", "type": "follows", "to": "step-1"}` says step-2 comes after step-1), the
  `type` one of `follows`, `duplicates` and `relates_to` (with an underscore as on the wire, where
  the command line says `relates-to`); a web link `on`, `title` and `url`, under the rules of *Item
  links and web links*. Any other field is refused by the CLI before anything is sent (an `internal`
  error naming the field), and so are a required field left out, a list written as anything but a
  list (`"criteria": "…"`, `"links": null`) and a `kind`, `delivery`, `reversibility` or `type`
  outside its values. A story's owner, a comment, an edit of an existing item and a removal are not
  in a plan: a plan only adds, and leaving an item link or a web link out of a plan applied again
  removes nothing (`reeve link rm`, *Item links and web links*). Run them after it.
- **A migrated ticket's state.** A story's `delivery` (`todo`, `in_progress`, `in_review` or
  `testing`, with an underscore) is the state a ticket had in the tracker it is moved from, and
  nothing else: the story is created in that state without the readiness gate being asked, and
  logged as imported unless that state is `todo` (a `todo` story is logged as created). So it
  needs `external_ref` on the same story (*Migrated items*), `done` is refused (a done ticket is
  the Jira import's to bring over, with its resolution), and either mistake is a problem of the
  whole plan (below). Copy both from the tracker's data: never choose a `delivery`, and never make
  up an `external_ref` to carry one. Leave `delivery` out of every story that is new work; never
  use it to start a story the planner would refuse to start.
- **Names.** Each item and decision has a local `name`, unique in the plan: lower-case words with
  hyphens (`send-invoice`), never shaped like a key (`GRA-31` is refused).
- **References.** `initiative`, `epic`, `on`, `story` and `blocked_by` name an item of the plan by
  its name, or else an existing item by its key (`GRA-20`) or external reference. `on` may name an
  initiative, an epic or a story. So may an item link's `from` and `to` and a web link's `on`: an
  item of any level, and among existing items a key is tried before an external reference. `story`
  and `blocked_by` name stories only (a blocker is between two stories), `epic` an epic and
  `initiative` an initiative: each of those looks among the items of its level alone. So a
  spelling that is one item's key and another item's external reference names the first under
  `links`, `web_links` and `on`, and can name the second under `blocks`, `epic` or `initiative`:
  name an existing item by its key wherever you have it.
- **Item links are not blockers.** `links` are item links: informational, they hold nothing back
  (*Item links and web links*). What must hold a story back goes under `blocks`. A plan written
  from another tool's data (a Jira export, a spreadsheet) puts a blocking relation ("blocks", "is
  blocked by", "depends on") under `blocks` when both ends are stories, or leaves it out; never
  under `links`, as `follows` or under any other name (kb/ADR-0031 R2). A blocking word as an
  item link's `type` (`blocks`, `blocked_by`, `depends_on`) is refused by the CLI before anything is
  sent: an `internal` error whose message points at `blocks`.
- **At most 500 item links and 500 web links** in one plan; one more is a problem of the whole
  plan (below). Put the rest in another plan, with the run's next `<n>`, that names the items by
  key: a name is local to one plan id.
- **The id.** `<skill>:<KEY>:<run_id>:<n>`, built like an idempotency key, the plan taking the run's
  next `<n>`. Applying a finished plan's id again creates nothing and answers every name with
  `created` false, so a retry (`rate_limited`, a lost answer) sends the same file again. A second
  plan in a run takes a new `<n>`.
- **Checked whole.** The planner validates the whole plan before writing anything and reports
  every problem at once: a `validation` error whose message lists them, separated by `; `. This
  apply wrote nothing. Show every problem; fix what is the plan's own mistake (a name, a reference,
  a field) and apply again under the same id, at most once; content the user gave (a title, a
  horizon, a decider, a web link's title or URL) is the user's to correct, never yours. After that
  check, a story that names a closed epic (an existing one, or one an earlier apply of the plan made
  under a plan name) is refused `epic_closed` (exit 2), so a plan with `validation` problems gets
  those first. That check runs before any write, but an epic that closes while the plan is being
  written refuses its story mid-plan, after the items before it, and the refusal looks the same. So
  an `epic_closed` from apply may have written part of the plan: say so, keep the plan's id, ask the
  user for an open epic for that story (or whether to reopen the closed one), correct the plan and
  apply it again under the same id, as below (*Closing an epic*). A story an earlier apply of the
  same plan id already made is skipped, not checked, so a retry resumes after its epic has closed.
- **Written piece by piece.** After the check each write commits on its own (the items, the
  decisions, the blockers, then each item link and each web link): a plan is not one transaction.
  A `validation` error that places each problem in the plan (`web link "Board" on "GRA-20": …`) is
  the check's, and this apply wrote nothing. Any other failure, one bare unplaced `validation`
  refusal included, may have written part of the plan.
  Whatever the code, keep the plan's id: finish by applying the same plan, corrected where the
  cause was in it, under the same id again. What is there is answered `created` false and the
  rest is written.
  Never send the rest under a new id: its names would create the items a second time. Apply again
  at most once (twice for `rate_limited`, as any retry). If it still fails, stop and say that plan
  `<id>` may be partly written and that applying the same plan again finishes it; never report its
  items as not created.

Read the answer by name: `value.items[]` gives each item's `key` (`item` is initiative, epic or
story), `value.decisions[]` each decision's `id`, and `value.blocks[]` each blocker edge, each with
`created`. Report each name with its key, and say which already existed (`created` false).
`value.links[]` gives each item link as stored (`from`, `from_level`, `type`, `to`, `to_level`:
keys, not names, and a `relates_to` may come back with its two ends swapped, being one item link
whichever end names it) and `value.web_links[]` each web link (`on`, `level`, `id`, and `title` and
`url` as stored), one entry per entry of the plan, in its order, each with `created`: false when
it was already there.

## Findings

`initiative findings` and `epic findings` answer the planner's advisory findings on that item:
computed on every read, never stored, and they never block a move. Each element has a `finding`:

| `finding` | Words | What the skills do |
|---|---|---|
| `empty_brief` | the brief is empty | write the brief (the skill's brief step) |
| `brief_cites_without_decision` (with `cites`, e.g. `["Jira", "decided"]`) | the brief cites <cites> but no required decision is on it | each cited choice is a triage candidate (`<plugin-root>/references/decision-triage.md`): record it and link the line to its record, or require a decision |
| `discovery_complete_with_open_decision` (with `decision_id`, `title`) | discovery is complete but decision #<decision_id> <title> is open | show it; reopening discovery or settling the decision is the user's call |
| `discovery_complete_without_stories` | discovery is complete but there are no stories | show it |

Any other `finding` is shown verbatim. Text-mode `show` lists the findings too.

## Migrated items: --external-ref

An item moved by hand from another tracker records the key it came from (a Jira key such as
`PIB-30`), so a later `reeve import jira` finds that item instead of creating a duplicate.

- On create: `reeve initiative create --title <title> --horizon <bucket> --brief-file <brief file> --external-ref <ref> --idempotency-key <key> --json`,
  `reeve epic create --initiative <KEY> --title <title> --brief-file <brief file> --external-ref <ref> --idempotency-key <key> --json`,
  `reeve story create --epic <KEY> --title <title> --kind story --criterion <text> --external-ref <ref> --idempotency-key <key> --json`.
- Set once on an item that has none: `reeve initiative edit <KEY> --version <v> --external-ref <ref> --json`,
  `reeve epic edit <KEY> --version <v> --external-ref <ref> --json`,
  `reeve story edit <KEY> --version <v> --external-ref <ref> --json`. The same value again is a
  no-op; a different one is a `validation` error (exit 1,
  `<KEY> already has external reference <ref>; it cannot be changed`): the reference cannot be
  changed once set. A stale `--version` is a
  `conflict` first.
- A reference names at most one item across initiatives, epics and stories, must look like a key
  (`PIB-30`) and must not be in this planner's own key space (a `GRA-` key on a `GRA` planner is
  a `validation` error, exit 1, as one another item holds is). Show the message; never retry with
  another value.
- `show` prints it (`value.external_ref`; text output `from: <ref>`), and an item can be read by it:
  `reeve initiative show <ref> --json` answers the item migrated from `<ref>`.

Before creating an item for something migrated, read by the reference first: an `ok` answer is
the item, already there.

## Reversibility

A required decision is `one-way` (hard to undo: undoing it costs more than a day or breaks
something others depend on) or `two-way`; a decision with none (null) is unclassified and treated
as two-way. The spellings differ by place: the CLI flag and a record's front matter say `one-way` /
`two-way`, the JSON answers and a plan say `one_way` / `two_way`, and text output prints
`one-way`. Pass `--reversibility` on every `decision require` the skills run (each skill says which
value); change it later only when the user asks (`decision edit`).

A one-way decision is decided only by its accepted record: link the record (*decision link*); it
cannot be closed as decided.

## Closing a decision

`decision close` takes exactly one of `--decided <text>` (what was decided, and where it is written
down) and `--withdrawn <text>` (why the decision is no longer needed); neither or both is a usage
error (exit 1, nothing sent). `--decided` on a one-way decision is a `validation` error, exit 1,
with the message "a one-way decision is decided by its accepted record; withdraw it if it is no
longer needed": show it and link the record instead, or withdraw the decision when the user says
it is no longer needed. Closing a closed decision is a `validation` error too ("already closed").

The `--decided` text says what was decided and where. Settled in the conversation (two-way), the
text alone will do. Settled by a behaviour doc rule, close only once the rule is merged on the
default branch, and name the path, the rule id and the PR:
`--decided "docs/behaviour/orgs.md org.R7 (app#123)"`. A one-way decision is settled only by its
accepted ADR, linked. A behaviour doc rule is closed as decided, never linked with `decision link`:
the planner reads a linked behaviour doc as "not accepted: unparsable front matter" on every check,
so a decision linked to one is never settled.

`value.closed.kind` is `decided` or `withdrawn` and `value.closed.via` is `interactive` or
`automation` (the kind of token that closed it); both are null on a decision closed before 0.2.0.

## The decision queue

`reeve decision ls --queue --json` answers the planner's readiness queue: `value.entries[]`, each
`{decision, group, lane, under, needed_in_reason, blocks[]}`, `value.discoveries[]` and `value.summary`. Read them in the order given,
never re-sort:

- **`group`**: `blocking` (open, and the readiness of at least one todo story names it), `open`
  (open, blocks nothing), `satisfied` (open, its record accepted), `closed`.
- **`lane`**: where it sits: `this_sprint` or `next_sprint` (a goal of that sprint, or a promise due by its end, needs
  it), `beyond`, `open` (nothing waits on it yet), `satisfied` or `closed`. A `beyond` entry or row with a
  `needed_in_reason` is in *Now, no goal yet* (under an initiative in the first horizon bucket); without one it is
  *Later*. A decision nested under a discovery row takes the row's lane, whatever its own. `review` is no longer sent;
  a planner that sent it meant a record waiting for review: read it as `open`.
- **`under`**: the key of the discovery row the decision sits under (the item it is on, when that item is a row), else
  null. A nested decision directly follows its row's place; its row says why it is needed.
- **`blocks[]`**: the todo stories it holds back, each `{key, title}`; empty outside the live groups.
- **`discoveries[]`**: the discovery rows: an initiative or epic without its discovery mark that holds unfinished
  stories (`key`, `level`, `title`). `also` names an epic's initiative when that is without its mark too, else null;
  `lane` is `this_sprint`, `next_sprint` or `beyond` (in Now); `blocks[]` are its todo stories and `under_way[]` its
  started ones, each `{key, title}`; `at` is the index in `entries` the row goes before (the length of `entries`: after
  the last). With `--on <KEY>` the only row is that item's own; with `--initiative <KEY>`, the initiative's and its
  epics'.
- **`needed_in_reason`** (on a row and on a standalone entry): why it is needed, by `kind`: `goal` (`outcome`),
  `promise` (`key`, `on`, `overdue`), or in Now the rule that placed it: `urgent` (`key`: the item whose urgent mark
  makes it so), `target_month` (`month`, YYYY-MM: its initiative's target month), `decision_due` (`id`: a decision due
  within a sprint length, overdue included: the entry itself, or one nested under the row), `held` (ranked by the
  stories it holds). `discovery` (`key`) comes from an older planner. `unknown` is a reason this CLI does not know: say
  it is needed and that the planner did not say why.
- **`summary`**: `{open, blocking, blocked_stories, overdue}`, counted over the blocking and open
  decisions only: `open` is both groups together, `blocked_stories` counts each story once, and
  `overdue` counts those whose `due` is before the planner's date (UTC).

Unscoped, the queue leaves closed decisions out; with `--on <KEY>` or `--initiative <KEY>` (not both) it
includes them, as `decision ls` does. A key that names nothing answers an empty queue, not
`not_found`. `--queue` with `--mine` is a usage error.

## decision link

`--repo` is the repository name as configured in the planner; the record must be readable at
`<household>/<repo>/<path>`, or at `<household>/<path>` when the household directory's own name is
`<repo>`. `--pr` is omitted only for a record already merged to the default branch. A repository
the planner does not check yet is accepted too: the link is stored and no check runs until the
repository is configured in the planner.

The `ok` envelope carries `immediate_check` beside `value`: its `outcome` is `stored` (the check
ran; read `value.check.kind`), `held`, `unreadable`, `failed`, or `repo_not_configured`. Read
`immediate_check.outcome` first for `repo_not_configured`, then `value.check.kind`.

An `accepted` or `not_accepted` check carries `check.reversibility` (`one_way` or `two_way`) when
the record's front matter sets `reversibility`; it is absent otherwise (never null), on every other
`check.kind`, and when the record's id does not match `--record`. When both it and the
decision's `reversibility` are set and they differ, say so (an unclassified decision, null, has
nothing to disagree with) ("the record says one-way, the decision two-way"); changing
either is the user's call.

| Result | Say |
|---|---|
| exit 0, `immediate_check.outcome` `repo_not_configured` (`check.kind` stays `unchecked`) | "Linked: <record> answers decision #<id> — record in an unchecked repository: the planner checks it once <repo> is configured." |
| exit 0, `check.kind` `proposed_pr_open` | "Linked: <record> answers decision #<id> — proposed, PR open." |
| exit 0, `accepted` | "Linked: … — accepted." |
| exit 0, `not_accepted` | "Linked: … — the record is <check.status>." |
| exit 0, `not_found` | "Linked, but the planner found no record at <repo>/<path>: check the repository name and path." |
| exit 1 with an `ok` envelope (`value` present) | "Linked; the check could not run here: <the stderr line>; it runs on the next scheduled check." |
| `refused`, or an `error` envelope other than `internal` | show the reasons or the message; nothing was linked |
| an `internal` error (the server may have stored the link before the CLI failed) | run `reeve decision show <id> --json`: a `record` naming this record means "Linked; …" as above, else nothing was linked |

## Sprints and goals

A sprint is a time box holding the team's goals (kb/ADR-0014 in the Reeve repository): at most one
sprint is active, one is the draft the next goals go into, and the rest are closed. A goal has an
outcome, a check ("we'll know when …"), an owner, notes, a confidence a person records, and links
to the work that serves it. A story serves a goal through a link to itself, its epic or its epic's
initiative (`via`: story, epic or initiative; the nearest link wins). Sprints and goals have
numeric ids, like decisions; items keep their keys.

**What a skill may do.** Agents read goals and link work; people set goals and judge them.

- **Read** the goals a story serves in `reeve story context <KEY> --json` (`value.goals[]`: the goal
  with its outcome, check, owner, notes and confidence, the sprint's dates, and `via`), and every
  story's in `story.goals[]` of the story lists. A goal's `notes` say why it matters and where its
  boundaries are: keep the work inside them.
- **Progress** comes from `reeve sprint show --json`: `value.counts.goals[]`, one per goal, matched
  to `value.sprint.goals[]` by `goal_id`. `completed` counts stories completed in the sprint,
  `in_flight` those started and not completed (`in_review`, in review or testing, is part of it),
  `todo` those not started, and `blocked_decisions` the open decisions holding back its unfinished
  stories. A goal's work is `completed + in_flight + todo` stories; say "3 of 7 completed, 2 in
  review", never a percentage. `value.counts.upkeep_completed` counts completed stories that serve
  no goal (upkeep).
- **Link** with `reeve goal link <id> <KEY> [<KEY> …] --json` when the user names the goal a story,
  epic or initiative serves, or confirms one you proposed (*Confirmation*); a link on an epic or an
  initiative covers its stories. `goal unlink` takes the link back off; unlinking an item that is
  not linked succeeds and changes nothing, and it sends one request per key, stopping at the first
  failure (the answer is that failure). A key that names no item is `not_found`.
- **Suggest** a confidence with `reeve goal suggest <id> on_track|at_risk|off_track '<note>' --json`
  while the sprint is active, the note saying what it rests on ("3 of 7 completed, 2 in review").
  It is a draft: it fills `suggested_confidence`, never `confidence`, and a person records it,
  changes it or leaves it. The latest suggestion wins; recording a confidence clears it.
- **Filter** stories with `reeve story ls --goal <id> --json` (the stories serving that goal of the
  active sprint), `--goal any` (serving some goal) or `--goal none` (upkeep: serving none).

A **closed sprint** is read with `reeve sprint show <id> --json`, the id from `sprint ls`. Its
numbers are recomputed now, so its answer also carries `value.at_close`, the counts at its close,
and `value.changed_since_close`. Report a closed sprint from `at_close`, and say "changed since
close" when `changed_since_close` is true. `blocked_decisions` is live for the active sprint; for a
closed one only `at_close`'s value means anything.

Without an id, `sprint show` answers the active sprint, else the draft; with no sprint at all it is
a `not_found` error (exit 1): say there is no sprint yet. The draft has no window: its counts are
zero.

**A person's commands.** These exist in the CLI, and a skill never runs them, whatever token it
holds: with an automation token the planner refuses every one `interactive_only` (exit 2), and with
a person's token it would act for them. When the user asks for one, show the command for them to
run, without `--json` (a person reads the CLI's text answer).

| Command | What it does |
|---|---|
| `reeve goal add --outcome <text> --check <text> [--owner <email>] [--notes <text>] [--active] --idempotency-key <key> --json` | adds a goal to the draft (the first goal creates the first draft), or to the active sprint with `--active`; `value`: `{goal, warnings[]}` (`no_goals`, `more_than_three_goals`: advice, never a refusal) |
| `reeve goal edit <id> --version <n> [--outcome <text>] [--check <text>] [--owner <email>] [--notes <text>] --json` | edits a goal; a stale `--version` is a `conflict` |
| `reeve goal rm <id> --version <n> --json` | removes a draft's goal and its links |
| `reeve goal confidence <id> on_track\|at_risk\|off_track [<note>] --json` | records the confidence (active sprint only) and clears any suggestion |
| `reeve sprint open [--ends YYYY-MM-DD] --json` | opens the draft (the end defaults to one sprint length after today) and creates the next draft |
| `reeve sprint close --verdict <goal id>=met\|partly_met\|missed[:<note>] --json` | closes the active sprint, one `--verdict` per goal (repeated); a malformed `--verdict` is a usage error (exit 1, nothing sent) |

**Refusals** (exit 2), worded as:

| `reason` | Words |
|---|---|
| `interactive_only` | only a person can do this (open or close a sprint, write a goal, record a confidence, or set, change or clear a promise: see *Promises*) |
| `sprint_closed` | the sprint is closed: its goals, links and confidence are read-only |
| `sprint_not_active` | the sprint is not active (a confidence, recorded or suggested, needs the active sprint) |
| `sprint_not_draft` | only a draft's goal can be removed |
| `sprint_active` | a sprint is already active; close it first |
| `verdict_missing` (with `goals`) | closing needs a verdict for goals <goals> |

## Promises

A promise is a date a person committed a story or an epic to, often to someone outside the team
(kb/ADR-0025 in the Reeve repository). It is shown, never enforced: no move, readiness, rank or
progress depends on it. An epic's promise applies to each of its stories that was not done when the
epic was promised; a story's date is then the earlier of its own and its epic's, and both stay
visible. Promise state is derived by the planner on every read, never stored.

**What a skill may do.** Agents read promises; people make them.

- **Read** a story's promise in `story.promise` of any story answer (`story ls`, `story context`),
  null when it has none. `on` is the date that counts and `holder` whose it is (`own` or `epic`);
  `own` is the story's own promise `{on, by, at, to}` and `epic` the epic's it inherits
  `{key, fact: {on, by, at, to}}`, each null when absent; `to` is the recipient (null = none).
  `state` is `open`, `overdue`, `kept` (done on or before the date), `late` (done after it) or
  `dropped`, null for a done story without a completion time; `due` (only while open) is
  `this_sprint` (by the active sprint's planned end), `next_sprint` (by the draft's) or `later`;
  `days` counts the days overdue or late. An epic's own promise is `value.promise` of
  `reeve epic show <KEY> --json`: `{fact, due, past}`, with no state of its own. Read these
  values; never compute a state, a period or a day count yourself.
- **Filter** with `reeve story ls --promised this-sprint|next-sprint|overdue|any --json`: `this-sprint` lists overdue promises
  and open ones due this sprint, `next-sprint` open ones due next sprint, `overdue` only overdue
  ones, `any` every open or overdue one. Kept, late and dropped promises never match. It combines
  with the other `story ls` flags (every flag given must hold).
- **Suggest** a date, never set one, and only a date the user, a brief or a ticket states; never
  estimate one. When such a date comes up (a brief names a deadline, a ticket says the customer's
  pilot starts on a day), say it in a comment on the item for a person to promise:
  `reeve comment add --item <KEY> --body 'Suggested promise: by 2026-12-04, to Acme (their pilot starts then).' --idempotency-key <key> --json`.
  The comment is a write: show it and write it under *Confirmation*. When nobody has stated a date
  (the user asks when something will be ready), ask the person for one; never pick a date to fill
  the gap.

**A person's commands.** These exist in the CLI, and a skill never runs them, whatever token it
holds: with an automation token the planner refuses every one `interactive_only` (exit 2), and with
a person's token it would promise for them. When the user asks for one, show the command for them to
run, without `--json` (a person reads the CLI's text answer). None takes a `--version`: a promise
does not change the item's version.

| Command | What it does |
|---|---|
| `reeve story promise <KEY> --on this-sprint\|next-sprint\|YYYY-MM-DD [--to <text>] --json` | promises the story by the date: `this-sprint` and `next-sprint` take that sprint's planned end as it is when saved (a later change to the sprint does not move it); `--to` names who it is promised to, and left out keeps the current recipient; `value.promise` as above |
| `reeve story promise <KEY> --to <text> --json` | changes only the recipient of the story's own promise (`--to ''` clears it); without a promise it is a `validation` error |
| `reeve story promise <KEY> --clear --json` | removes the story's own promise (clearing none changes nothing); `value.cleared` says whether it removed one (false when the story had none of its own) and `value.story` is the story after it, its epic's promise still applying as `value.story.promise` shows; `--clear` takes no other flag (a usage error) |
| `reeve epic promise <KEY> --on this-sprint\|next-sprint\|YYYY-MM-DD [--to <text>] --json` | promises the epic by the date, as for a story; each of its stories not done now gets the date too; `value.promise`: `{fact, due, past}` |
| `reeve epic promise <KEY> --to <text> --json` | changes only the recipient of the epic's promise (`--to ''` clears it) |
| `reeve epic promise <KEY> --clear --json` | removes the epic's promise from the epic and its stories; `value.cleared` says whether it removed one and `value.epic` is the epic after it |

One of `--on`, `--to` and `--clear` is required, and an `--on` that is neither a shortcut nor a
calendar date is a usage error (exit 1, nothing sent).

**Refusals and errors.** `interactive_only` (exit 2): only a person can promise (set, change or
clear a promise). These are `validation` errors (exit 1), each with the planner's message to show:
a done story (`<KEY> is done: a done story cannot be promised`), a date before today (`the date
<date> is past: promise today or later`; keeping an overdue promise's own date while changing its
recipient is allowed), a shortcut with no such sprint (`there is no active sprint: give a date`,
`there is no next sprint yet: give a date`) or whose planned end is past, and a recipient over 200
characters.

## Item links and web links

An item link says how two items relate (kb/ADR-0031 in the Reeve repository): one **follows** the
other (it comes after it in a sequence), **duplicates** it (it covers the same work) or **relates
to** it. The two are different items of any level: an initiative, an epic or a story. A web link is
a title and a URL on one item: a page kept elsewhere, such as a scenario page or a board. Both are
shown, never enforced, and neither changes an item's version, so no command here takes `--version`
or an idempotency key. `duplicates` closes, merges and moves nothing: both items stay as they are.
Dropping a duplicate story is a separate move, made only where a skill says so
(`reeve story mv <KEY> done --resolution dropped --version <n> --json`). The item link does not
replace the comment `Duplicate of <DUP>.` that triage writes on `<KEY>` (*Idempotency keys*); where
both are written, `<KEY>` is the item that duplicates and `<DUP>` the one it duplicates:
`reeve link add <KEY> duplicates <DUP> --json`.

**An item link never holds a story back.** Readiness, moves, rank, progress and goals do not read
it. `follows` is an order people read, not a blocker: a story may start before the one it follows is
done. So never record a dependency as `follows`, and never word an item link as "blocked by",
"depends on" or "waits for". A dependency that must hold a story back is a blocker, between two
stories: `blocks` in a plan (*Plans*), or `reeve story block <KEY> --by <OTHER> --json` (*Other
flags*). Between anything else there is no blocker: say so and record nothing for it, unless the
user then asks for the order itself to be shown as `follows`. No item link name means blocking:
`blocks`, `blocked-by` or `depends-on` where the name goes is a usage error (exit 1, nothing sent)
whose text points at `reeve story block`.

**Which item comes first.** In `reeve link add <KEY> follows|duplicates|relates-to <OTHER> --json`,
`<KEY>` is always the item that follows, duplicates or relates; there is no `is-followed-by` name.
`reeve link add GRA-32 follows GRA-31 --json` says GRA-32 comes after GRA-31. From the other item
the same item link is listed with `direction` `in` and the `label` "is followed by" or "is
duplicated by". `relates-to` is the same from both sides: one item link whichever end added it,
listed as `out` on both. A `relates-to` is removed with either item first. Removing what is not
there succeeds and changes nothing, so a removal named the wrong way round answers `ok` and removes
nothing. From an entry of `<KEY>`'s `links[]`: `direction` `out` is removed with
`reeve link rm <KEY> <name> <item.key> --json`, `direction` `in` with
`reeve link rm <item.key> <name> <KEY> --json` (`<name>` is the entry's `type`, a `relates_to`
written `relates-to`). The answer lists the item links of the item named first: the item link is
gone when no entry of it has that `type`, `direction` `out` and the other item as `item.key`.

**Spelling.** The command line writes the names with a hyphen (`relates-to`); the wire, so `type`
in every answer and in a plan file, with an underscore (`relates_to`). `follows` and `duplicates`
are the same in both. `relates_to` on the command line is a usage error, and `relates-to` in a plan
is refused by the CLI before anything is sent.

**The answers.** `link add` and `link rm` answer the lists the item has after the call (`value[]`:
its item links, or with `--url` its web links), `link ls` both. An item link is `{type, direction,
label, item}`: `direction` is `out` when this item is the one that follows, duplicates or relates
and `in` when the other one is; `label` is the wording for this side ("follows", "is followed by",
"duplicates", "is duplicated by", "relates to"); `item` is the other item, `{key, level, title}`
(`level` is initiative, epic or story), without its delivery state on purpose. A web link is
`{id, title, url}`, the title and the URL as stored. Adding what is already there succeeds and
changes nothing. A key that names no item is `not_found` (so is every `reeve link` on a planner
older than 0.8.0: see the version notes at the top), and an item link from an item to itself
a `validation` error, on `link rm` as on `link add` (both exit 1). A key or external reference
that is not shaped like one (`gra-31`, `31`) is a usage error.

**A web link's title and URL.** Compose them inside these rules; outside them the planner answers
a `validation` error (exit 1) with its message to show:

- The title is 1 to 200 characters on one line: no line break, tab or other control character. It
  is stored trimmed.
- The URL is `http` or `https`, at most 1 000 characters, with no user name or password in it
  (`https://user:secret@…` is refused: the planner's activity log keeps the URL after the web link
  is removed). Never add a URL that carries a secret in its path, query or fragment (a signed or
  share-token link): removing the web link does not remove it from the log; say why and leave it
  out.
- An item has the same URL once. The same URL with the same title again changes nothing; with
  another title it is refused ("this item already has a web link to that URL, titled …"): a web
  link is not edited. Remove it with `reeve link rm <KEY> --url <url> --json`, then add it with the
  new title.
- The URL is stored as the planner's URL parser writes it (`HTTPS://Example.com/a` is
  `https://example.com/a`), and two spellings of one address are the same URL; `link rm --url`
  finds it by either. A URL the item does not have removes nothing and answers `ok`.

**What a skill may do.**

- **Read** them wherever an answer holds one item: `value.links[]` and `value.web_links[]` of
  `story show`, `initiative show` and `epic show`, `value.story.links[]` and
  `value.story.web_links[]` of `story context`, each empty when there are none. An answer that lists
  items (`story ls`, `epic ls`, `initiative ls`, `search`) carries neither list, and nor do the epic
  and the initiative inside `story context`: there, absent means not loaded, never "none". Read
  those with `reeve link ls <KEY> --json`. A single-item answer with no `links` or `web_links` field
  at all (an older CLI or planner) means not known, never "none". Take them as context (what the
  work comes after, what it duplicates, which pages describe it); whether a story may start is
  `readiness` alone.
- **Add or remove** one when the user names it, or confirms one you proposed (*Confirmation*).
  Several additions at once go in a plan (*Plans*), as several creates do. A plan only adds
  (*Plans*): run each removal as its own `reeve link rm`, one after the other.

## Brief templates

A brief template is a named Markdown text that an admin of the planner keeps for one level,
`initiative` or `epic` (a story has none), and that a new brief can start from. Each level has at
most one **default**. A template only prefills a brief when the item is created: the item keeps no
reference to it, nothing is checked against it, and editing or removing a template changes no
brief. Templates have numeric ids, like decisions. Every member reads them; only an admin writes
them.

This is not the layout the planning skills write a brief by
(`<plugin-root>/skills/planning-initiative/reference/brief-template.md`): that file is Lorekeeper's
and says how a skill sets out a brief; a brief template is a text kept in the planner.

**Which brief a create gets.** `reeve initiative create` and `reeve epic create` decide it by what
the command passes:

| The create passes | The brief starts as |
|---|---|
| `--brief-file <brief file>` or `--brief <md>` | that text, an empty one too (`--brief ''`, an empty file, empty standard input): never a template |
| `--template <template name>` | the body of the level's template with that name, compared trimmed and without regard to case; a name the level has no template for is a `validation` error ("no initiative brief template is named …") and nothing is created |
| `--no-template` | empty |
| none of them | the body of the level's default template; empty when the level has no default |

A brief flag together with `--template`, and `--template` together with `--no-template`, are usage
errors (exit 1, nothing sent); `--no-template` beside a brief flag changes nothing. The create's
answer carries the brief the item got (`value.brief`). A create retried with its
`--idempotency-key` answers the item it made, also when the template was edited or removed in
between. `reeve apply` never applies a template: a plan's item without `brief` gets an empty brief,
whatever the default (*Plans*).

**What a skill does.** The planning skills write the brief themselves and create with
`--brief-file` (one item) or through `reeve apply` (two or more), so a brief template, the default
included, never reaches an item a skill creates. Keep it so: never leave the brief file out to get
the default, and never add `--template` or `--no-template` to a create a skill runs. Use a template
only when the user asks for one by name or asks for the planner's default: then run the create as
*Other flags* writes it (`--template <template name>`, or with no brief flag for the default), and
show `value.brief` as what the item starts from. An item made without a brief elsewhere (the web
client, a person's own command) may hold a template's body with nothing filled in. The planner does
not mark it: the item names no template, and the `empty_brief` finding (*Findings*) does not
report a brief that holds a template's text.

**Reading.** `reeve template ls --json` answers every template and
`reeve template ls --level initiative|epic --json` one level's (*Commands*): each is
`{id, level, name, body, is_default, version}`, `body` the Markdown text as the admin wrote it and
`is_default` true on the level's default. `reeve template show <id> --json` answers one. The list
is empty when the planner has none; an id no template has is `not_found` (exit 1), and a `--level`
other than `initiative` or `epic` a usage error. In a sentence, name a template by its level and
name ("the initiative brief template Scenario"), and say which one is the default.

**An admin's commands.** These change what every later create starts from, so a skill runs one only
when the user asks for exactly that change, as a write under *Confirmation*; it never creates,
edits or removes a template, or moves the default, on its own judgment. The body is Markdown and
goes through a file, as a brief does (*Arguments*). None takes an idempotency key.

| Command | What it does |
|---|---|
| `reeve template create --level initiative\|epic --name <template name> --body-file <body file> --json` | creates a template; `value` is the template, with `is_default` false and `version` 1 (it is not the default until `template default`). The name is 1 to 100 characters on one line, stored trimmed, and unique at its level whatever its case; the body must not be blank. Creating one that is there with the same body changes nothing and answers the stored template, so a retry is safe; the same name with another body is refused (edit that one) |
| `reeve template edit <id> --version <n> [--name <template name>] [--body-file <body file>] --json` | renames the template, replaces its whole body, or both; `value` is the template with its new `version`. `--version` is the one last read (`template show`); an edit that changes nothing answers `ok` and keeps the version. The level cannot be changed |
| `reeve template rm <id> --json` | removes the template; `value` is empty (`{}`). If it was the default, its level has none afterwards. Removing one that is gone is `not_found`, so read the list before a retry |
| `reeve template default <id> --json` / `reeve template default <id> --clear --json` | marks the template as its level's default, taking the mark off the level's previous one; `--clear` takes the mark off this template if it holds it, and the level then has no default; otherwise nothing changes, and the level's default stays. `value` is the template with its `is_default`; the `version` does not change. Marking the default again changes nothing |
| `reeve template create --level initiative\|epic --name <template name> --body <md> --json` / `reeve template edit <id> --version <n> --body <md> --json` | a one-line body inline, in place of `--body-file` (the two together are a usage error; `template create` needs one of them) |

**Refusals and errors.** Show the message, and never retry with another name or body of your own.

- `forbidden` (exit 2; the message is the one word "forbidden"): the signed-in user is not an
  admin of the planner, and only an admin writes templates. This is not a sign-in problem: do not
  tell the user to run `reeve auth login`, and go on with the run. Say that changing brief templates
  takes an admin. A member's `template ls` and `template show` still answer. The planner does not
  ask for a person here: an admin's automation token writes templates too.
- `validation` (exit 1), each with the planner's message: a name another template of the level has
  ("the initiative brief template #1 is already named "Scenario": edit that one, or choose another
  name"; the message gives the id to edit), a name that is not 1 to 100 characters on one line, a
  blank body, and on `initiative create` or `epic create` a `--template` name the level has no
  template for.
- `conflict` (exit 1, with `current`): the `--version` of a `template edit` is stale. Read the
  template again, show what changed, and retry once with the new version (*Envelope and exit
  status*).
- `not_found` (exit 1): no template has that id (`template show`, `edit`, `rm`, `default`), or the
  planner is older than 0.9.0 (every `reeve template`: see the version notes at the top).

## Wording the planner's answers

Readiness is read, never computed (kb/ADR-0003 R1). A required decision with `closed` set is
"closed: decided: <closed.reason>" or "closed: withdrawn: <closed.reason>" by `closed.kind`
("closed: <closed.reason>" when it is null). An open one, with `record: null`, is "no record"; else its
`check.kind`: `unchecked` "not checked yet" (with a record in a repository the planner does not
check yet, readiness says "record in an unchecked repository"), `proposed_pr_open` "proposed, PR open", `accepted`
"accepted", `not_accepted` "record <check.status>" (with `check.superseded_by`: "record
superseded by <id>, re-point"), `not_found` "record not found".

A decision's `reversibility` reads "one-way", "two-way" or, when null, "unclassified".

An epic with `closed` set reads, after its key and title, "closed: completed", "closed: dropped" or "closed: merged
into <closed.merged_into>" by `closed.resolution`, as the CLI's own line does; add "on 26 Dec 2026 by <closed.by>"
(from `closed.at`) when the date or the person matters. An epic with `closed` null is open and says nothing about it.

**Open** required decision: `closed` is null and `check.kind` is not `accepted`. A closed decision
is never open, whatever its record; skills that list open decisions use this definition.

| `reason` | Words |
|---|---|
| `untriaged` | untriaged |
| `no_criteria` | no acceptance criteria |
| `ancestor_discovery_incomplete` | discovery not complete on <item> |
| `decision_no_record` | decision: no record — #<decision_id> <title> |
| `decision_unchecked` | decision: not checked yet — #<decision_id> <title> |
| `decision_proposed_pr_open` | decision: proposed, PR open — #<decision_id> <title> |
| `decision_record_not_found` | decision: record not found — #<decision_id> <title> |
| `decision_repo_not_configured` | decision: record in an unchecked repository — #<decision_id> <title> (the record is in a repository the planner does not check yet; it is checked once that repository is configured) |
| `decision_not_accepted` | decision: record <status> — #<decision_id> <title>; with `superseded_by`: decision: record superseded by <superseded_by>, re-point — #<decision_id> <title> |
| `blocked_by` | in a list: blocked by <story> (<delivery>); in full: blocked by <story>: todo, not yet started by anyone (todo, no `owner`) / blocked by <story>: todo, owned by <owner> / blocked by <story>: <delivery>, owned by <owner>; it unblocks when merged, or ask its owner / blocked by <story>: <delivery>, no owner; it unblocks when merged. <delivery> is written with a space (`in_review` → in review). Without `delivery` (an older planner): blocked by <story> |
| `unknown` | a reason this CLI does not know; update the CLI (`reeve update`) |

Any other `reason` is a delivery rule; show it verbatim. A story is "ready" when `readiness.ready`
is true, else "blocked: " and its reasons in these words.

A story's promise, from `story.promise` (dates as "20 Nov"): `open` reads "promised by 20 Nov", with
"· this sprint" or "· next sprint" by `due`; a `state` of null (a done story without a completion
time) reads "promised by 20 Nov"; `overdue` "overdue <days> d · 20 Nov"; `kept` "kept ·
20 Nov"; `late` "done <days> d late · 20 Nov"; `dropped` "dropped · 20 Nov". With `holder` `epic`,
add "· via <epic.key>". Add "to <to>" when the recipient matters to the answer. In a sentence about a
promise, give the year ("ABC-12 is promised by 20 Nov 2026 to Acme"): the date stays on a done
story long after the day. An epic's promise reads "promised by 20 Nov", with the period by `due`,
or "past 20 Nov" when `past`.

An item link, from `links[]`, reads as its `label`, then the other item's key and title: "follows
GRA-31 Retry failed matches", "is followed by GRA-32 Show match history", "relates to GRA-12 Faster
mentor matching". Use the label as given, and never word an item link as blocking ("blocked by",
"depends on", "waits for"): only a `blocked_by` reason says that a story is held back. A web link
reads as its title and its URL, the URL whole.

A sprint's promises, from `sprint show`'s `promises[]`, go under "Promises due <range>": the day
after `promises_after` to the sprint's `ends_on` ("Promises due 11–24 Nov"; "Promises due up to
24 Nov" when `promises_after` is null). Each row is the key and title, "to <to>" when there is a
recipient, then the words above for its `state` (no period on a sprint row) and "· via <epic_key>"
when `holder` is `epic`. Say once under the list: a promise is to a date, so work done after it
counts as late, even inside the sprint.

The active sprint's `earlier_unfinished[]` go after its promises under "Earlier, unfinished", each worded as a sprint
row (its state says open or overdue); leave the heading out when the list is empty.
