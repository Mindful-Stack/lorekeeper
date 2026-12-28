// scripts/__tests__/brief-templates.test.js — node --test
// GRA-916: the planning skills lay a brief out by the instance's default brief template. The fake
// seeds templates on request (REEVE_FAKE_TEMPLATES=1) so the skills' scenarios cover both cases;
// the scenarios test the behaviour, and the rule itself is written once, in the reference.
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
  // the epic template's placeholder says "decided": a cite that comes from template text alone
  assert.deepEqual(call(['epic', 'findings', 'GRA-23'], env).envelope.value, [{ finding: 'brief_cites_without_decision', cites: ['decided'] }]);
});

test('GRA-15 has an empty brief, with or without the seeded templates', () => {
  for (const env of [{}, { REEVE_FAKE_TEMPLATES: '1' }]) assert.equal(call(['initiative', 'show', 'GRA-15'], env).envelope.value.brief, '');
});
test('REEVE_FAKE_TEMPLATES=1 seeds the templates with no REEVE_FAKE_LOG too', () => {
  const r = call(['template', 'ls', '--level', 'epic'], { REEVE_FAKE_TEMPLATES: '1', REEVE_FAKE_LOG: null });
  assert.deepEqual(r.envelope.value.map((t) => [t.name, t.is_default]), [['Outline', true]]);
});
test('the skills\' fallback layout is brief-layout.md, and it exists', () => {
  assert.ok(fs.existsSync(path.join(root, 'skills', 'planning-initiative', 'reference', 'brief-layout.md')));
});
