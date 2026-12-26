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
  const r = spawnSync(fake, [...args, '--json'], { encoding: 'utf8', env: { ...process.env, REEVE_FAKE_LOG: log, ...env } });
  return { status: r.status, envelope: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null };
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

const PI = read('skills/planning-initiative/SKILL.md');
const RE = read('skills/refining-epic/SKILL.md');
const REF = read('references/reeve-cli.md');

test('the planning skills read the level\'s brief templates', () => {
  assert.ok(PI.includes('`reeve template ls --level initiative --json`'));
  assert.ok(RE.includes('`reeve template ls --level epic --json`'));
});
test('the skills say what a default, no default and a template\'s own text mean', () => {
  for (const [name, text] of [['planning-initiative', PI], ['refining-epic', RE]]) {
    assert.match(text, /is_default/, `${name}: the default is the one marked`);
    assert.match(text, /not yet written/i, `${name}: a brief that is a template's text`);
    assert.match(text, /no default/i, `${name}: no default behaves as before`);
    assert.match(text, /brief-layout\.md/, `${name}: Lorekeeper's own layout`);
  }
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
      else if (/\.(md|js|edn|json)$/.test(e.name) && read(path.relative(root, p)).includes('brief-template.md')) stale.push(path.relative(root, p));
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
