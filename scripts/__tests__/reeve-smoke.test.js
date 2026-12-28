// scripts/__tests__/reeve-smoke.test.js — node --test
// The real-planner smoke's pure parts (helpers/reeve-smoke.js): the Commands table, the fixture's coverage, placeholder
// binding and the shape checks. The smoke itself is reeve-real-server.test.js.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const s = require('./helpers/reeve-smoke');

const ok = (value) => ({ status: 0, stdout: JSON.stringify({ outcome: 'ok', value }) + '\n', stderr: '' });

test('commandRows reads the Commands table only and reads \\| inside a cell as |', () => {
  const md = [
    '## Envelope', '', '| Envelope | Exit |', '|---|---|', '| `{"outcome":"ok"}` | 0 |', '',
    '## Commands', '', '| Command | Read |', '|---|---|',
    '| `reeve a show <KEY> --json` | `value.x` |',
    '| `reeve b create --kind story\\|bug --json` | `value.key` |', '',
    'No command lists the buckets.', '',
    '## decision link', '', '| Result | Say |', '|---|---|', '| exit 0 | "Linked" |',
  ].join('\n');
  assert.deepEqual(s.commandRows(md), [
    { row: '`reeve a show <KEY> --json`', read: '`value.x`' },
    { row: '`reeve b create --kind story|bug --json`', read: '`value.key`' },
  ]);
});
test('commandRows finds the rows of the reference, each with its Read cell', () => {
  const rows = s.commandRows(fs.readFileSync(path.join(__dirname, '..', '..', 'references', 'reeve-cli.md'), 'utf8'));
  for (const r of rows) {
    assert.match(r.row, /^`reeve [a-z]+( [a-z]+)?[ `]/, r.row);
    assert.match(r.read, /`value/, r.row);
  }
});

test('formsOf: every `reeve …` span is a form, and an "(or `--flag …`)" suffix is the form before it with its first flag replaced', () => {
  assert.deepEqual(s.formsOf('`reeve story ls --epic <KEY> --json` / `reeve story ls --untriaged --json`').map((f) => f.required), [['--epic', '--json'], ['--untriaged', '--json']]);
  assert.deepEqual(s.formsOf('`reeve comment add --decision <id> --body <text> --json` (or `--story <KEY>`)').map((f) => [f.label, f.required]), [
    ['comment add --decision <id> --body <text> --json', ['--decision', '--body', '--json']],
    ['comment add --story <KEY>', ['--story', '--body', '--json']],
  ]);
  assert.deepEqual(s.formsOf('`reeve epic ls [--initiative <KEY>] --json`')[0].required, ['--json']); // a [optional] flag is not required
  assert.deepEqual(s.formsOf('`reeve search <text> --json`').map((f) => f.words), ['search']); // a one-word command stops at its placeholder
});
test('readPaths: the field paths of a Read cell, with nesting and relative fields kept', () => {
  assert.deepEqual(s.readPaths('`value.brief`, `.owner` (null = not complete), `.version`'), ['value.brief', 'value.owner', 'value.version']);
  assert.deepEqual(s.readPaths('`value[]`: `{story, readiness: {ready, reasons[]}}`; `story.key`, `.title`. Untriaged: kind `story` with no epic'),
    ['value[]', 'value[].story', 'value[].readiness', 'value[].readiness.ready', 'value[].readiness.reasons[]', 'value[].story.key', 'value[].story.title']);
  assert.deepEqual(s.readPaths('`value[]`: `id`, `record` (null = no record), `check.kind`, `closed` (null, or `{at, by}`); closed ones too'),
    ['value[]', 'value[].id', 'value[].record', 'value[].check.kind', 'value[].closed', 'value[].closed.at', 'value[].closed.by']);
  assert.deepEqual(s.readPaths('`value.key`; a bucket the planner does not have is a `validation` error'), ['value.key']);
});

const ROW = '`reeve epic ls [--initiative <KEY>] --json`';
const READ = '`value[]`: `key`';
const TWO = '`reeve story ls --epic <KEY> --json` / `reeve story ls --untriaged --json`';
const OR = '`reeve comment add --decision <id> --body <text> --json` (or `--story <KEY>`)';
const r = (row, read = READ) => ({ row, read });
const entry = (o = {}) => ({ row: ROW, argv: ['epic', 'ls', '--initiative', '{{initiative.key}}', '--json'], reads: ['value[].key'], types: { 'value[].key': 'string' }, ...o });
const twoEntry = (alternates) => ({ row: TWO, argv: ['story', 'ls', '--epic', 'X', '--json'], alternates, reads: ['value[].key'], types: { 'value[].key': 'string' } });
const orEntry = (alternates) => ({ row: OR, argv: ['comment', 'add', '--decision', '7', '--body', 'B', '--json'], alternates, reads: ['value[].key'], types: { 'value[].key': 'string' } });
test('coverageProblems: a fixture that covers its rows, forms and reads has none', () => {
  assert.deepEqual(s.coverageProblems([r(ROW)], { seed: [], entries: [entry()] }), []);
  assert.deepEqual(s.coverageProblems([r(TWO), r(OR)], { seed: [], entries: [
    twoEntry([['story', 'ls', '--untriaged', '--json']]),
    orEntry([['comment', 'add', '--story', 'S', '--body', 'B', '--json']]),
  ] }), []);
});
test('coverageProblems names each defect', () => {
  const cases = [
    [[r(ROW), r('`reeve epic show <KEY> --json`')], [entry()], /^0 entries for the row `reeve epic show/],
    [[r(ROW)], [entry(), entry()], /^2 entries for the row `reeve epic ls/],
    [[r(ROW)], [entry(), entry({ row: '`reeve epic gone --json`' })], /names no row of the Commands table: `reeve epic gone/],
    // a missing alternate, a duplicated one, and the "or" form left out
    [[r(TWO)], [twoEntry(undefined)], /no run covers the form story ls --untriaged --json/],
    [[r(TWO)], [twoEntry([['story', 'ls', '--epic', 'Y', '--json']])], /2 runs cover the form story ls --epic <KEY> --json/],
    [[r(TWO)], [twoEntry([['story', 'ls', '--epic', 'Y', '--json']])], /no run covers the form story ls --untriaged --json/],
    [[r(OR)], [orEntry(undefined)], /no run covers the form comment add --story <KEY>/],
    [[r(ROW)], [entry({ argv: ['epic', 'show', 'X', '--json'] })], /run "epic show X --json" matches 0 of the row's forms/],
    [[r(ROW)], [entry({ argv: ['epic', 'ls', '--json', '--initiative', 'X'] })], /run "epic ls --json --initiative X" must end with --json/],
    [[r(ROW)], [entry({ argv: ['epic', 'ls', '--owner', 'X', '--json'] })], /--owner is not in the row/],
    // reads against the reference's Read cell
    [[r(ROW, '`value[]`: `key`, `title`')], [entry()], /the reference's Read names value\[\]\.title, which no read reaches/],
    // a known name under another parent is not covered by that name elsewhere (review round 2)
    [[r(ROW, '`value[]`: `key`, `record.key`')], [entry({ reads: ['value[].key', 'value[].record'], types: { 'value[].key': 'string', 'value[].record': 'object' } })], /names value\[\]\.record\.key, which no read reaches/],
    // "the same fields" inherits the list row's paths, value[] read as value (review round 3)
    [[r('`reeve epic ls --json`', '`value[]`: `key`, `title`'), r('`reeve epic show <KEY> --json`', '`value`: one epic, the same fields')],
      [entry({ row: '`reeve epic ls --json`', argv: ['epic', 'ls', '--json'], reads: ['value[].key', 'value[].title'], types: { 'value[].key': 'string', 'value[].title': 'string' } }),
        entry({ row: '`reeve epic show <KEY> --json`', argv: ['epic', 'show', 'X', '--json'], reads: ['value.key'], types: { 'value.key': 'string' } })],
      /`reeve epic show <KEY> --json`: the reference's Read names value\.title, which no read reaches/],
    [[r(ROW)], [entry({ reads: [], types: {} })], /the entry reads nothing/],
    [[r(ROW)], [entry({ unread: { 'value[].title': 'x' } })], /unread value\[\]\.title is not in the reference's Read/],
    [[r(ROW)], [entry({ unread: { 'value[].key': 'x' } })], /unread value\[\]\.key is read/],
    [[r(ROW, '`value[]`: `key`, `title`')], [entry({ unread: { 'value[].title': '' } })], /unread value\[\]\.title needs a reason/],
    [[r(ROW, '`value[]`: `key`, `title`')], [entry({ unread: { 'value[].title': 5 } })], /unread value\[\]\.title needs a reason/],
    [[r(ROW)], [entry({ types: {} })], /read value\[\]\.key has no declared type/],
    [[r(ROW)], [entry({ types: { 'value[].key': 'string', 'value[].title': 'string' } })], /type for value\[\]\.title, which is not read/],
    [[r(ROW)], [entry({ types: { 'value[].key': 'text' } })], /value\[\]\.key: text is not a JSON type/],
    [[r(ROW)], [entry({ may_be_empty: ['value.items[]'] })], /may_be_empty value\.items\[\] names no array the entry reads/],
    [[r(ROW)], [entry()], /seed step 1 must end with --json/, [{ argv: ['epic', 'create', '--json', '--title', 'T'] }]],
  ];
  for (const [rows, entries, want, seed = []] of cases) {
    const got = s.coverageProblems(rows, { seed, entries });
    assert.ok(got.some((p) => want.test(p)), `${want}: got ${JSON.stringify(got)}`);
  }
});

test('readPaths throws on a span it cannot classify and pins the real reference', () => {
  assert.throws(() => s.readPaths('`value.a`, see `mystery` here'), /cannot classify `mystery`/);
  assert.throws(() => s.readPaths('`.x`'), /no field to follow/);
  assert.deepEqual(s.readPaths('`value[]`, `.x`'), ['value[]', 'value[].x']); // a path without a dot is its own parent
  const rows = s.commandRows(fs.readFileSync(path.join(__dirname, '..', '..', 'references', 'reeve-cli.md'), 'utf8'));
  for (const x of rows) assert.ok(s.readPaths(x.read).every((p) => p.startsWith('value')), x.row);
  const of = (prefix) => s.readPaths(rows.find((x) => x.row.startsWith(prefix)).read);
  assert.deepEqual(of('`reeve story context'), ['value', 'value.story', 'value.epic', 'value.initiative', 'value.required_decisions[]', 'value.blockers[]', 'value.comments[]', 'value.readiness', 'value.goals[]', 'value.goals[].goal', 'value.goals[].starts_on', 'value.goals[].ends_on', 'value.goals[].via', 'value.attachments[]', 'value.attachments[].id', 'value.attachments[].owner.item', 'value.attachments[].filename',
    'value.story.links[]', 'value.story.links[].type', 'value.story.links[].direction', 'value.story.links[].label', 'value.story.links[].item', 'value.story.links[].item.key', 'value.story.links[].item.level', 'value.story.links[].item.kind', 'value.story.links[].item.title',
    'value.story.web_links[]', 'value.story.web_links[].id', 'value.story.web_links[].title', 'value.story.web_links[].url']);
  assert.deepEqual(of('`reeve link add <KEY> --url'), ['value[]', 'value[].id', 'value[].title', 'value[].url']);
  assert.deepEqual(of('`reeve attachment get'), ['value.path']);
  // a linked item's kind is read where an item link is (GRA-884)
  assert.ok(of('`reeve link ls').includes('value.links[].item.kind'));
  assert.ok(of('`reeve link add <KEY> follows').includes('value[].item.kind'));
  assert.ok(of('`reeve link rm <KEY> follows').includes('value[].item.kind'));
  assert.ok(of('`reeve story show').includes('value.links[].item.kind'));
  assert.ok(of('`reeve sprint show <id>').includes('value.at_close.goals[]'));
  assert.ok(of('`reeve decision ls').includes('value[].closed.reason'));
  assert.ok(of('`reeve story ls').includes('value[].story.version'));
});
test('"the same fields" needs a value[] list source', () => {
  const rows = [r('`reeve epic ls --json`', '`value`: `key`'), r('`reeve epic show <KEY> --json`', '`value`: one epic, the same fields')];
  assert.throws(() => s.coverageProblems(rows, { seed: [], entries: [] }).concat(s.coverageProblems(rows, { seed: [], entries: [entry({ row: rows[1].row, argv: ['epic', 'show', 'X', '--json'], reads: ['value.key'], types: { 'value.key': 'string' } })] })), /does not read a value\[\] list/);
});

test('bind fills dotted placeholders and refuses unbound or non-scalar ones', () => {
  assert.deepEqual(s.bind(['show', '{{epic.key}}', 'v{{epic.version}}'], { epic: { key: 'SKS-2', version: 3 } }), ['show', 'SKS-2', 'v3']);
  assert.throws(() => s.bind(['{{story.key}}'], {}), /unbound \{\{story\.key\}\}/);
  assert.throws(() => s.bind(['{{epic}}'], { epic: { key: 'SKS-2' } }), /\{\{epic\}\} is an object/);
});

const E = (o = {}) => ({ row: 'r', argv: [], reads: ['value.brief', 'value.items[].key'], types: { 'value.brief': 'string', 'value.items[].key': 'string|null' }, ...o });
test('realProblems: a complete answer has none, a declared union admits both types', () => {
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: [{ key: 'A' }, { key: null }] })), []);
});
test('realProblems names a missing field, an empty array, a type outside the declaration and a wrong expected value', () => {
  assert.deepEqual(s.realProblems(E(), ok({ items: [{ key: 'A' }] })), ["the planner's answer has no value.brief"]);
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: [{}] })), ["the planner's answer has no value.items[0].key"]);
  assert.match(s.realProblems(E(), ok({ brief: 'b', items: [] }))[0], /^the planner's value\.items\[\] is empty/);
  assert.deepEqual(s.realProblems(E({ may_be_empty: ['value.items[]'] }), ok({ brief: 'b', items: [] })), []);
  assert.deepEqual(s.realProblems(E(), ok({ brief: 1, items: [{ key: 'A' }] })), ["the planner's value.brief is number, the fixture declares string"]);
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: {} })), ["the planner's value.items is not an array"]);
  const linked = E({ reads: ['value.check.kind'], types: { 'value.check.kind': 'string' }, expect: { 'value.check.kind': 'accepted' } });
  assert.deepEqual(s.realProblems(linked, ok({ check: { kind: 'unchecked' } })), ['the planner\'s value.check.kind is "unchecked", expected "accepted"']);
  assert.deepEqual(s.realProblems(linked, ok({ check: { kind: 'unchecked' } }), { expect: false }), []);
});
test('realProblems checks every element of an array, not the first', () => {
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: [{ key: 'A' }, {}] })), ["the planner's answer has no value.items[1].key"]);
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: [{ key: 'A' }, { key: 3 }] })), ["the planner's value.items[].key is number, the fixture declares string|null"]);
  assert.deepEqual(s.realProblems(E(), ok({ brief: 'b', items: [{ key: 'A' }, { key: 'B' }, { key: 'C' }, 7] })), ["the planner's answer has no value.items[3].key"]);
});
test('realProblems: null is a type, and a plain declaration refuses it', () => {
  assert.deepEqual(s.realProblems(E(), ok({ brief: null, items: [{ key: 'A' }] })), ["the planner's value.brief is null, the fixture declares string"]);
});
test('realProblems accepts only exit 0 with an ok envelope', () => {
  assert.match(s.realProblems(E(), { status: 1, stdout: '', stderr: "error: unexpected argument '--x'\n" })[0], /^no JSON envelope on stdout \(exit 1\): error: unexpected argument/);
  assert.match(s.realProblems(E(), { status: 2, stdout: '{"outcome":"refused","reasons":[{"reason":"no_criteria"}]}', stderr: '' })[0], /^outcome refused \(exit 2\)/);
  const unreadable = { status: 1, stdout: JSON.stringify({ outcome: 'ok', value: { brief: 'b', items: [{ key: 'A' }] } }), stderr: 'decision 7: cannot read x\n' };
  assert.deepEqual(s.realProblems(E(), unreadable), ['exit 1 with an ok envelope: decision 7: cannot read x']);
});

test('fakeProblems blames the fake for a missing field, a different type set or an empty array', () => {
  const FIX = 'fix test/fixtures/reeve-bin/reeve';
  const e = E({ reads: ['value.owner', 'value.items[]'], types: { 'value.owner': 'string|null', 'value.items[]': 'object' } });
  const real = { outcome: 'ok', value: { owner: null, items: [{ a: 1 }] } };
  assert.deepEqual(s.fakeProblems(e, real, ok({ owner: null, items: [{ b: 2 }] })), []);
  assert.deepEqual(s.fakeProblems(e, real, ok({ items: [{}] })), [`the fake's answer has no value.owner (the planner's has it); ${FIX}`]);
  assert.deepEqual(s.fakeProblems(e, real, ok({ owner: 'dan@example.com', items: [{}] })), [`value.owner is null from the planner but string from the fake; ${FIX}`]);
  assert.deepEqual(s.fakeProblems(e, real, ok({ owner: null, items: [] })), [`value.items[] is object from the planner but (nothing: empty) from the fake; ${FIX}`]);
  // the planner reaches {string,null} across elements; a fake that only ever gives string is a subset, not the same
  const e2 = E({ reads: ['value.items[].key'], types: { 'value.items[].key': 'string|null' } });
  const real2 = { outcome: 'ok', value: { items: [{ key: 'A' }, { key: null }] } };
  assert.deepEqual(s.fakeProblems(e2, real2, ok({ items: [{ key: 'A' }, { key: 'B' }] })), [`value.items[].key is null|string from the planner but string from the fake; ${FIX}`]);
  assert.deepEqual(s.fakeProblems(e2, real2, ok({ items: [{ key: null }, { key: 'B' }] })), []);
  // the planner's array empty, the fake's not (and the reverse)
  assert.deepEqual(s.fakeProblems(e2, { outcome: 'ok', value: { items: [] } }, ok({ items: [{ key: 'A' }] })), [`value.items[].key is (nothing: empty) from the planner but string from the fake; ${FIX}`]);
  assert.deepEqual(s.fakeProblems(e, real, { status: 1, stdout: '', stderr: "error: unexpected argument '--household'\n" }),
    [`the fake answered exit 1 without an envelope: error: unexpected argument '--household'; ${FIX}`]);
});

test('refusalProblems accepts only exit 2 with a refused envelope naming the reason, and blames the side it is told to', () => {
  const refused = (status, reason) => ({ status, stdout: JSON.stringify({ outcome: 'refused', reasons: [{ reason }] }) + '\n', stderr: '' });
  assert.deepEqual(s.refusalProblems('interactive_only', refused(2, 'interactive_only')), []);
  assert.deepEqual(s.refusalProblems('interactive_only', refused(2, 'sprint_closed')), ['outcome refused (exit 2) sprint_closed, expected refused interactive_only']);
  assert.deepEqual(s.refusalProblems('interactive_only', refused(1, 'interactive_only')), ['exit 1 with a refused envelope, expected 2']);
  assert.deepEqual(s.refusalProblems('interactive_only', ok({}), 'fix it'), ['outcome ok (exit 0), expected refused interactive_only; fix it']);
  assert.deepEqual(s.refusalProblems('interactive_only', { status: 1, stdout: '', stderr: 'error: unexpected argument\n' }), ['no JSON envelope on stdout (exit 1): error: unexpected argument']);
  // a refusal case's `with` is judged as a check on reasons[] (GRA-570's epic_closed names its epic)
  const closed = (epic) => ({ outcome: 'refused', reasons: [{ reason: 'epic_closed', epic }], overridable: false });
  const want = [{ at: 'reasons[]', some: { reason: 'epic_closed', epic: '{{e}}' } }];
  assert.deepEqual(s.checkProblems(closed('GRA-5'), want, { e: 'GRA-5' }), []);
  assert.equal(s.checkProblems(closed('GRA-9'), want, { e: 'GRA-5' }).length, 1);
});
test('coverageProblems: a refusal case ends with --json and names its reason', () => {
  const fixture = { seed: [], entries: [], refusals: [{ argv: ['story', 'promise', 'GRA-1', '--clear'], reason: 'interactive_only' }, { argv: ['epic', 'promise', 'GRA-2', '--clear', '--json'] }] };
  assert.deepEqual(s.coverageProblems([], fixture), ['refusal 1 must end with --json', 'refusal 2 needs the reason it expects']);
});
test('coverageProblems: a refusal case\'s `with` names fields of its reason, never the reason itself', () => {
  const fixture = { seed: [], entries: [], refusals: [{ argv: ['epic', 'close', 'E-1', '--json'], reason: 'epic_closed', with: { reason: 'epic_has_open_stories', epic: 'E-1' } }] };
  assert.deepEqual(s.coverageProblems([], fixture), ['refusal 1: `with` must not set reason (the case\'s `reason` names it)']);
});

test('checkProblems: some, none and all on the elements of an array, their values bound from the scope', () => {
  const env = { outcome: 'ok', value: [{ type: 'relates_to', item: { key: 'SKS-2' } }, { type: 'follows', item: { key: 'SKS-3' } }] };
  const scope = { epic: { key: 'SKS-2' }, story: { key: 'SKS-9' } };
  assert.deepEqual(s.checkProblems(env, undefined, scope), []);
  assert.deepEqual(s.checkProblems(env, [{ at: 'value[]', some: { type: 'relates_to', 'item.key': '{{epic.key}}' } }, { at: 'value[]', none: { 'item.key': '{{story.key}}' } }], scope), []);
  // a removed element that is still answered, and a survivor that is not
  assert.deepEqual(s.checkProblems(env, [{ at: 'value[]', none: { type: 'relates_to', 'item.key': '{{epic.key}}' } }], scope), ['1 element(s) of value[] have {type: "relates_to", item.key: "SKS-2"}, expected none']);
  assert.deepEqual(s.checkProblems(env, [{ at: 'value[]', some: { type: 'follows', 'item.key': '{{story.key}}' } }], scope), ['no element of value[] has {type: "follows", item.key: "SKS-9"}']);
  // every field of one element, not one field each from two
  assert.deepEqual(s.checkProblems(env, [{ at: 'value[]', some: { type: 'follows', 'item.key': 'SKS-2' } }], scope).length, 1);
  // all: every element, and never an empty list (a dropped list must not pass)
  const made = { value: { items: [{ created: true }, { created: false }], links: [] } };
  assert.deepEqual(s.checkProblems(made, [{ at: 'value.items[]', all: { created: true } }], {}), ['1 of 2 element(s) of value.items[] have {created: true}, expected every one of at least one']);
  assert.deepEqual(s.checkProblems(made, [{ at: 'value.links[]', all: { created: false } }], {}), ['0 of 0 element(s) of value.links[] have {created: false}, expected every one of at least one']);
  assert.deepEqual(s.checkProblems({ value: {} }, [{ at: 'value.links[]', all: { created: false } }], {}).length, 1, 'a missing list is no list');
  assert.deepEqual(s.checkProblems({ value: { items: [{ created: true }] } }, [{ at: 'value.items[]', all: { created: true } }], {}), []);
  assert.throws(() => s.checkProblems(env, [{ at: 'value[]', some: { 'item.key': '{{nobody.key}}' } }], scope), /unbound \{\{nobody\.key\}\}/);
});
test('replayProblems: the second run answers the same keys, ids and ends, the same records, with every created false', () => {
  const reads = ['value.items[].key', 'value.items[].created', 'value.links[].from', 'value.links[].created', 'value.web_links[].id'];
  const types = { 'value.items[].key': 'string', 'value.items[].created': 'boolean', 'value.links[].from': 'string', 'value.links[].created': 'boolean', 'value.web_links[].id': 'number' };
  const entry = { reads, types, replay: { same: ['value.items[].key', 'value.links[].from', 'value.web_links[].id'], checks: [{ at: 'value.items[]', all: { created: false } }, { at: 'value.links[]', all: { created: false } }] } };
  const first = { outcome: 'ok', value: { items: [{ key: 'A-1', created: true }], links: [{ from: 'A-1', created: true }], web_links: [{ id: 4 }] } };
  const second = (value) => ok(value);
  assert.deepEqual(s.replayProblems(entry, first, second({ items: [{ key: 'A-1', created: false }], links: [{ from: 'A-1', created: false }], web_links: [{ id: 4 }] }), {}), []);
  // a second item under the same name, a web link stored twice, and `created` true on a replay
  assert.deepEqual(s.replayProblems(entry, first, second({ items: [{ key: 'A-2', created: true }], links: [{ from: 'A-1', created: false }], web_links: [{ id: 5 }] }), {}), [
    'the second run\'s value.items[].key is ["A-2"], the first run\'s ["A-1"]', 'the second run\'s value.web_links[].id is [5], the first run\'s [4]',
    'the second run: 0 of 1 element(s) of value.items[] have {created: false}, expected every one of at least one']);
  // a replay that drops a list entirely
  assert.deepEqual(s.replayProblems(entry, first, second({ items: [{ key: 'A-1', created: false }], web_links: [{ id: 4 }] }), {}), [
    "the second run's answer has no value.links",
    'the second run\'s value.links[].from is [], the first run\'s ["A-1"]', "the second run's value.links[] has 0 element(s), the first run's 1",
    'the second run: 0 of 0 element(s) of value.links[] have {created: false}, expected every one of at least one']);
  // an element more that no compared field reaches, and `all` holds for it: its shape and the length catch it
  assert.deepEqual(s.replayProblems(entry, first, second({ items: [{ key: 'A-1', created: false }], links: [{ from: 'A-1', created: false }, { created: false }], web_links: [{ id: 4 }] }), {}), [
    "the second run's answer has no value.links[1].from", "the second run's value.links[] has 2 element(s), the first run's 1"]);
  // a record that changed outside the compared fields, and a read of another type
  assert.deepEqual(s.replayProblems(entry, first, second({ items: [{ key: 'A-1', created: false }], links: [{ from: 'A-1', to: 'B-9', created: false }], web_links: [{ id: '4' }] }), {}), [
    "the second run's value.web_links[].id is string, the fixture declares number", 'the second run\'s value.web_links[].id is ["4"], the first run\'s [4]',
    'the second run\'s value.links[] is [{"from":"A-1","to":"B-9"}], the first run\'s [{"from":"A-1"}] (created aside)']);
  assert.deepEqual(s.replayProblems(entry, first, { status: 1, stdout: '{"outcome":"error","code":"validation","message":"m"}', stderr: '' }, {}), ['the second run answered exit 1, outcome error validation m']);
});
test("checkProblems: an object is judged as one element, and a whole placeholder keeps its value's type", () => {
  const scope = { bet: { id: 2, name: 'Bet' } };
  const shown = (value) => ({ outcome: 'ok', value });
  const check = [{ at: 'value', all: { id: '{{bet.id}}', name: '{{bet.name}}' } }];
  assert.deepEqual(s.checkProblems(shown({ id: 2, name: 'Bet' }), check, scope), []);
  // the first template answered for every id: another id, another name
  assert.deepEqual(s.checkProblems(shown({ id: 1, name: 'Scenario' }), check, scope), ['0 of 1 element(s) of value have {id: 2, name: "Bet"}, expected every one of at least one']);
  assert.equal(s.checkProblems(shown({ id: '2', name: 'Bet' }), check, scope).length, 1, 'the number 2, not the text');
  assert.equal(s.checkProblems({ outcome: 'ok' }, check, scope).length, 1, 'a missing object is no element');
  assert.deepEqual(s.checkProblems(shown({ title: 'id 2' }), [{ at: 'value', all: { title: 'id {{bet.id}}' } }], scope), [], 'inside other text it binds as text');
  assert.throws(() => s.checkProblems(shown({}), [{ at: 'value', all: { id: '{{nobody.id}}' } }], scope), /unbound \{\{nobody\.id\}\}/);
  assert.throws(() => s.checkProblems(shown({}), [{ at: 'value', all: { id: '{{bet}}' } }], scope), /\{\{bet\}\} is an object/);
});
test('checkProblems: {{named.<name>}} is the key the same answer gives that plan name', () => {
  const env = { outcome: 'ok', value: { items: [{ name: 'a', key: 'A-1' }, { name: 'b', key: 'A-2' }], links: [{ from: 'A-2', type: 'follows', to: 'A-1' }] } };
  const check = [{ at: 'value.links[]', some: { from: '{{named.b}}', type: 'follows', to: '{{named.a}}' } }];
  assert.deepEqual(s.checkProblems(env, check, {}), []);
  const reversed = { outcome: 'ok', value: { ...env.value, links: [{ from: 'A-1', type: 'follows', to: 'A-2' }] } };
  assert.deepEqual(s.checkProblems(reversed, check, {}), ['no element of value.links[] has {from: "A-2", type: "follows", to: "A-1"}']);
  assert.throws(() => s.checkProblems(env, [{ at: 'value.links[]', some: { from: '{{named.c}}' } }], {}), /unbound \{\{named\.c\}\}/);
});
test('coverageProblems: a check names an array the entry reads and one way to judge it; a replay names what must stay the same', () => {
  const rows = [r('`reeve link ls <KEY> --json`', '`value.links[]`: `type`')];
  const e = (o) => ({ seed: [], entries: [entry({ row: rows[0].row, argv: ['link', 'ls', 'X', '--json'], reads: ['value.links[].type'], types: { 'value.links[].type': 'string' }, ...o })] });
  assert.deepEqual(s.coverageProblems(rows, e({ checks: [{ at: 'value.links[]', some: { type: 'follows' } }], replay: { same: ['value.links[].type'], checks: [{ at: 'value.links[]', all: { type: 'follows' } }] } })), []);
  assert.deepEqual(s.coverageProblems(rows, e({ checks: [{ at: 'value.links', some: { type: 'follows' } }, { at: 'value.web_links[]', none: { id: 1 } }, { at: 'value.links[]' }, { at: 'value.links[]', some: { type: 'x' }, none: { type: 'y' } }, { at: 'value.links[]', all: {} }] })), [
    `${rows[0].row}: checks[0]: value.links names no object the entry reads a field of (an array's path ends in [])`, `${rows[0].row}: checks[1]: value.web_links[] names no array the entry reads`,
    `${rows[0].row}: checks[2] needs exactly one of some, none, all`, `${rows[0].row}: checks[3] needs exactly one of some, none, all`, `${rows[0].row}: checks[4]: all needs at least one field to compare`]);
  assert.deepEqual(s.coverageProblems(rows, e({ checks: [{ some: { type: 'x' } }] })), [`${rows[0].row}: checks[0] needs \`at\`, the array it reads (a path ending in []) or the object`]);
  // an object a show answers: a field of it is read
  const show = [r('`reeve template show <id> --json`', '`value`: `id`')];
  const shown = (o) => ({ seed: [], entries: [entry({ row: show[0].row, argv: ['template', 'show', '1', '--json'], reads: ['value.id'], types: { 'value.id': 'number' }, ...o })] });
  assert.deepEqual(s.coverageProblems(show, shown({ checks: [{ at: 'value', all: { id: 1 } }] })), []);
  assert.deepEqual(s.coverageProblems(show, shown({ checks: [{ at: 'value.id', all: { id: 1 } }] })), [`${show[0].row}: checks[0]: value.id names no object the entry reads a field of (an array's path ends in [])`]);
  assert.deepEqual(s.coverageProblems(rows, e({ replay: { same: [] } })), [`${rows[0].row}: replay needs \`same\`, the paths a second run must answer unchanged`]);
  assert.deepEqual(s.coverageProblems(rows, e({ replay: { same: ['value.links[].label'], checks: [{ at: 'value.links[]', every: { type: 'x' } }] } })), [
    `${rows[0].row}: replay.checks[0] needs exactly one of some, none, all`, `${rows[0].row}: replay.same value.links[].label is not read`]);
});

test('liveConfig skips without REEVE_SMOKE_SEED and lists what else a live run lacks', () => {
  assert.match(s.liveConfig({}).skip, /REEVE_SMOKE_SEED is not set/);
  assert.deepEqual(s.liveConfig({ REEVE_SMOKE_SEED: 'seed.json', REEVE_URL: 'http://127.0.0.1:7476' }), { skip: false, missing: ['REEVE_REAL_BIN', 'REEVE_TOKEN'] });
  assert.deepEqual(s.liveConfig({ REEVE_SMOKE_SEED: 'seed.json', REEVE_REAL_BIN: 'reeve', REEVE_URL: 'u', REEVE_TOKEN: 't' }), { skip: false, missing: [] });
  // the seed alone decides skipping: the CLI's own variables in a developer shell are not a smoke run
  assert.match(s.liveConfig({ REEVE_REAL_BIN: 'reeve', REEVE_URL: 'u', REEVE_TOKEN: 't' }).skip, /REEVE_SMOKE_SEED is not set/);
  assert.match(s.liveConfig({ REEVE_TOKEN: 't', REEVE_SMOKE_SEED: '' }).skip, /REEVE_SMOKE_SEED is not set/);
});
test('a check can compare an array of scalars by the element itself ($)', () => {
  const env = { outcome: 'ok', value: { moved: ['GRA-7', 'GRA-8'] } };
  assert.deepEqual(s.checkProblems(env, [{ at: 'value.moved[]', some: { $: '{{k}}' } }], { k: 'GRA-8' }), []);
  assert.deepEqual(s.checkProblems(env, [{ at: 'value.moved[]', some: { $: 'GRA-9' } }], {}), ['no element of value.moved[] has {$: "GRA-9"}']);
});
test('a check\'s run must name a run of its entry', () => {
  const rows = [{ row: '`reeve story ls --epic <KEY> --json` / `reeve story ls --untriaged --json`', read: '`value[]`: `key`' }];
  const entry = { row: rows[0].row, argv: ['story', 'ls', '--epic', 'GRA-1', '--json'], alternates: [['story', 'ls', '--untriaged', '--json']], reads: ['value[].key'], types: { 'value[].key': 'string' } };
  const with_ = (run) => ({ seed: [], entries: [{ ...entry, checks: [{ at: 'value[]', some: { key: 'GRA-2' }, run }] }] });
  assert.deepEqual(s.coverageProblems(rows, with_(1)), []);
  assert.deepEqual(s.coverageProblems(rows, with_(2)), ['`reeve story ls --epic <KEY> --json` / `reeve story ls --untriaged --json`: checks[0]: run 2 names no run of the entry']);
});

test('checkProblems: criteria are judged on the one story that also has the key and version', () => {
  const story = (key, version, flags) => ({ key, version, criteria: flags.map((done, i) => ({ text: `c${i}`, done })) });
  const check = [{ at: 'value[].story', some: { key: 'A', version: 4, 'criteria.0.done': true, 'criteria.1.done': false } }];
  const list = (...stories) => ({ outcome: 'ok', value: stories.map((x) => ({ story: x })) });
  assert.deepEqual(s.checkProblems(list(story('A', 4, [true, false])), check, {}), []);
  assert.equal(s.checkProblems(list(story('A', 4, [true, true]), story('B', 9, [true, false])), check, {}).length, 1, 'another story holding the flags does not stand in');
});
