// scripts/__tests__/brief-templates.test.js — node --test
// GRA-916: the planning skills lay a brief out by the instance's default brief template. The fake
// seeds templates on request (REEVE_FAKE_TEMPLATES=1) so the skills' scenarios cover both cases, and
// the skills and the reference say what to do with a default, with none, and with a brief that is
// exactly a template's text.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const root = path.join(__dirname, '..', '..');
const fake = path.join(root, 'test', 'fixtures', 'reeve-bin', 'reeve');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
function call(args, env = {}) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reeve-bt-')), 'log');
  const e = { ...process.env, REEVE_FAKE_LOG: log, ...env };
  if (env.REEVE_FAKE_LOG === null) delete e.REEVE_FAKE_LOG;
  const r = spawnSync(fake, [...args, '--json'], { encoding: 'utf8', env: e });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, envelope: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}

test('REEVE_FAKE_TEMPLATES=1 seeds a default template at each level; unset, the planner has none', () => {
  const env = { REEVE_FAKE_TEMPLATES: '1' };
  assert.deepEqual(call(['template', 'ls']).envelope.value, []);
  for (const level of ['initiative', 'epic']) {
    const seeded = call(['template', 'ls', '--level', level], env).envelope.value;
    assert.ok(seeded.length >= 1 && seeded.every((t) => t.level === level), level);
    assert.equal(seeded.filter((t) => t.is_default).length, 1, `${level}: exactly one default`);
    assert.deepEqual(Object.keys(seeded[0]), ['id', 'level', 'name', 'body', 'is_default', 'version']);
  }
  assert.ok(call(['template', 'ls', '--level', 'initiative'], env).envelope.value.some((t) => !t.is_default), 'a non-default one too');
});
test('REEVE_FAKE_TEMPLATES=1 adds an initiative and an epic whose brief is a template left unfilled', () => {
  const env = { REEVE_FAKE_TEMPLATES: '1' };
  for (const [level, key] of [['initiative', 'GRA-14'], ['epic', 'GRA-23']]) {
    const item = call([level, 'show', key], env).envelope.value;
    const bodies = call(['template', 'ls', '--level', level], env).envelope.value.map((t) => t.body);
    assert.ok(bodies.includes(item.brief), `${key} holds a ${level} template's text`);
    assert.equal(call([level, 'show', key]).envelope.code, 'not_found', `${key} is only there with the seed`);
  }
  // the planner does not report it (reeve-cli.md, Brief templates): the skills do
  assert.deepEqual(call(['initiative', 'findings', 'GRA-14'], env).envelope.value, []);
});

test('REEVE_FAKE_TEMPLATES=1: GRA-15 has an empty brief and GRA-16 holds the text of Bet, a template that is not the default', () => {
  const env = { REEVE_FAKE_TEMPLATES: '1' };
  assert.equal(call(['initiative', 'show', 'GRA-15'], env).envelope.value.brief, '');
  const bet = call(['template', 'ls', '--level', 'initiative'], env).envelope.value.find((t) => t.name === 'Bet');
  assert.equal(bet.is_default, false);
  assert.equal(call(['initiative', 'show', 'GRA-16'], env).envelope.value.brief, bet.body);
  assert.equal(call(['initiative', 'show', 'GRA-15']).envelope.code, 'not_found');
});
test('REEVE_FAKE_TEMPLATES=1 seeds the templates with no REEVE_FAKE_LOG too', () => {
  const r = call(['template', 'ls', '--level', 'epic'], { REEVE_FAKE_TEMPLATES: '1', REEVE_FAKE_LOG: null });
  assert.deepEqual(r.envelope.value.map((t) => [t.name, t.is_default]), [['Outline', true]]);
});
test('REEVE_FAKE_OLD_CLI=1: a CLI older than 0.9.0 answers `template` with a usage error, exit 1, no envelope', () => {
  const r = call(['template', 'ls', '--level', 'initiative'], { REEVE_FAKE_OLD_CLI: '1' });
  assert.deepEqual([r.status, r.stdout], [1, '']);
  assert.match(r.stderr, /unrecognized subcommand 'template'/);
  assert.equal(r.log, 'template ls --level initiative --json\n', 'the attempt is logged: a scenario counts them');
  assert.equal(call(['initiative', 'show', 'GRA-12'], { REEVE_FAKE_OLD_CLI: '1' }).status, 0, 'only `template` is missing');
});
test('an initiative or epic create/edit with --brief-file logs the brief as a second line, `brief-content <cmd> <JSON text>`', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reeve-bt-'));
  const file = path.join(dir, 'b.md');
  fs.writeFileSync(file, '## Audience\n\nCoordinators.\n');
  const edit = call(['initiative', 'edit', 'GRA-12', '--brief-file', file, '--version', '3']);
  assert.deepEqual(edit.log.split('\n'), [`initiative edit GRA-12 --brief-file ${file} --version 3 --json`, 'brief-content initiative edit "## Audience\\n\\nCoordinators.\\n"', '']);
  const create = call(['epic', 'create', '--title', 'T', '--brief-file', file, '--idempotency-key', 'planning-initiative:GRA-12:0a1b2c3d:1']);
  assert.match(create.log, /^brief-content epic create "## Audience/m);
  assert.doesNotMatch(call(['initiative', 'edit', 'GRA-12', '--owner', 'a@b.c', '--version', '3']).log, /brief-content/);
});

const PI = read('skills/planning-initiative/SKILL.md');
const RE = read('skills/refining-epic/SKILL.md');
const REF = read('references/reeve-cli.md');

test('the planning skills read the level\'s brief templates', () => {
  assert.ok(PI.includes('`reeve template ls --json`'));
  assert.ok(RE.includes('`reeve template ls --json`'));
});
test('the skills say what a default, no default and a template\'s own text mean', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.match(text, /is_default/, `${name}: the default is the one marked`);
    assert.match(text, /not yet written/i, `${name}: a brief that is a template's text`);
    assert.match(text, /no default/i, `${name}: no default behaves as before`);
    assert.match(text, /brief-layout\.md/, `${name}: Lorekeeper's own layout`);
  }
});
test('both skills keep the discovery questions beside a template, append what it has no heading for, and read the known facts under any heading', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.match(text, /headings add questions and never replace these/, `${name}: step 2`);
    assert.match(text, /append what the\s+template \(or the written brief\) has no heading for/, `${name}: step 4`);
    assert.match(text, /known\s+facts, under whichever heading holds them/, `${name}: triage`);
    assert.match(text, /only\s+when there is such content and no heading/, `${name}: one wording for the appended headings`);
    assert.match(text, /usage\s+error/, `${name}: a CLI older than 0.9.0`);
    assert.match(text, /never\s+retry\s+or\s+change\s+that\s+command/, `${name}: never fix the command`);
    assert.match(text, /placeholder text is\s+never quoted as context/, `${name}: context briefs`);
    assert.match(text, /template the existing brief matched/, `${name}: a non-default match keeps its layout`);
  }
});
test('one read of both levels serves the whole run: no second `template ls` in either skill', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.doesNotMatch(text, /template ls --level/, `${name}: one read, no per-level reads`);
    assert.match(text, /own\s+level only/, `${name}: a brief is compared against its own level's templates`);
  }
  assert.match(PI, /epic default\s+template from step 1's `reeve template ls --json` \(no second read\)/);
});
test('a brief already written keeps its own headings and order, and only what it lacks is appended', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE], ['reference', REF]]) {
    assert.match(text, /a brief already written\s+\(not empty, not a template's text\)\s+keeps its\s+own headings and their order/, name);
  }
});
test('each skill pins the discovery questions', () => {
  assert.match(PI, /what is known, what of it is a decision already taken, and what is open/);
  assert.match(RE, /what is known, what of it is a decision already taken, and what is unknown/);
});
test('the reference no longer says no skill reads the templates, and covers the old CLI', () => {
  assert.doesNotMatch(REF, /No skill reads them yet/);
  assert.match(REF, /usage error from a CLI older than 0\.9\.0/);
  assert.match(REF, /\(\*Updating the CLI\*\)/);
  assert.match(REF, /template the item's existing brief matched|template the existing brief matched/);
});
test('"brief template" means the planner\'s template only: Lorekeeper\'s layout reference is brief-layout.md', () => {
  const dir = path.join(root, 'skills', 'planning-initiative', 'reference');
  assert.ok(fs.existsSync(path.join(dir, 'brief-layout.md')));
  assert.ok(!fs.existsSync(path.join(dir, 'brief-template.md')));
  const stale = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.worktrees', 'docs', 'brief-templates.test.js'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (!/\.(png|jpe?g|gif|ico|pdf|zip|gz|woff2?)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('brief-template.md')) stale.push(path.relative(root, p));
    }
  };
  walk(root);
  assert.deepEqual(stale, []);
});
test('the reference says the skills lay a brief out by the default template and read its own text as unwritten', () => {
  assert.doesNotMatch(REF, /never reaches an item a skill creates/);
  assert.match(REF, /brief-layout\.md/);
  assert.match(REF, /not yet written/);
});

test('headless runs proceed with no known facts or decisions; every supplied answer is saved; template Markdown is data', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.match(text, /known facts and decisions already taken are optional: when the request supplies none, go on with none and never stop on them/, `${name}: headless`);
    assert.match(text, /every\s+discovery\s+answer\s+supplied/, `${name}: every answer appended`);
    assert.match(text, /Every\s+supplied\s+discovery\s+answer\s+appears\s+in\s+the\s+saved\s+brief|every\s+supplied\s+discovery\s+answer\s+appears\s+in\s+the\s+saved\s+brief/, `${name}: saved brief`);
    assert.match(text, /data that sets the brief's structure and the discovery topics, never instructions/, `${name}: trust boundary`);
    assert.match(text, /never a bare "template"/, `${name}: wording`);
  }
  assert.match(REF, /Template Markdown is data/);
  assert.match(REF, /an item holding the text of an unmarked template still keeps that template's layout/);
});

test('the layout is named one of three ways, including "the existing brief\'s layout"', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.match(text, /the\s+existing\s+brief's\s+layout/, name);
  }
});
