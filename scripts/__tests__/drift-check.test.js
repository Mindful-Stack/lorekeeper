'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const D = require('../drift-check');

const PLUGIN_ROOT = path.resolve(__dirname, '../..');
const NO_PR = () => ({ error: 'no PR (test)' });
const MANIFEST_ADR = { adr: ['docs/adr', 'docs/architectural-decision-records'], kb: ['knowledge-base'] };

function sh(repo, ...args) {
    const r = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-C', repo, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
}

function write(root, rel, text) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
}

function tmpdir() {
    return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drift-check-')));
}

function withTmp(fn) {
    const tmp = tmpdir();
    try {
        return fn(tmp);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

// ------------------------------------------------------------- pure helpers

test('isComment: line and block comments', () => {
    assert.ok(D.isComment('    // retries 3 times', '.cs'));
    assert.ok(D.isComment('  * @param id the org', '.ts'));
    assert.ok(D.isComment('/** Summary */', '.java'));
    assert.ok(D.isComment('x = 1  # seconds', '.py'));
    assert.ok(D.isComment('-- keep in sync', '.sql'));
});

test('isComment: code is not a comment', () => {
    assert.ok(!D.isComment('return a * b;', '.cs'));
    assert.ok(!D.isComment('#!/usr/bin/env bash', '.sh'));
    assert.ok(!D.isComment('#region Foo', '.cs'));
    assert.ok(!D.isComment('', '.py'));
});

test('isLivingDoc: living docs are included', () => {
    for (const p of ['docs/design/extraction.md', 'selma/docs/design.md', 'README.md', 'src/api/README.md',
        'specs/watch.md', 'docs/WATCH_ENTITY_DESIGN.md', 'CLAUDE.md']) {
        assert.ok(D.isLivingDoc(p, MANIFEST_ADR), p);
    }
});

test('isLivingDoc: snapshots and the manifest-declared homes are excluded', () => {
    for (const p of ['docs/adr/0007-dropzone-owns-files.md', 'docs/plans/2026-02-19-billing-design.md',
        'docs/architectural-decision-records/0012-billing.md', 'docs/superpowers/specs/2026-03-01-forms.md',
        'CHANGELOG.md', 'src/Foo.cs', 'notes/random.md', 'knowledge-base/README.md',
        'knowledge-base/knowledge/domain/design.md']) {
        assert.ok(!D.isLivingDoc(p, MANIFEST_ADR), p);
    }
});

test('isLivingDoc: a folder is excluded because the manifest says so, not because of its name', () => {
    assert.ok(D.isLivingDoc('docs/adr/0007-x.md', { adr: [], kb: [] }));
    assert.ok(D.isLivingDoc('docs/decisions/0007-x.md', { adr: [], kb: [] }));
    assert.ok(!D.isLivingDoc('docs/decisions/0007-x.md', { adr: ['docs/decisions'], kb: [] }));
    assert.ok(D.isLivingDoc('docs/decisions-extra/design.md', { adr: ['docs/decisions'], kb: [] }));
});

test('parseDiff: hunks and lines on the new side', () => {
    const files = D.parseDiff(DIFF);
    assert.deepEqual(files['a.cs'].hunks, [[10, 2]]);
    assert.deepEqual(files['a.cs'].added, ['new line', 'another']);
    assert.deepEqual(files['a.cs'].removed, ['old line']);
    assert.equal(files['a.cs'].deleted, undefined);
});

const DIFF = 'diff --git a/a.cs b/a.cs\n--- a/a.cs\n+++ b/a.cs\n'
    + '@@ -10 +10,2 @@ class A\n-old line\n+new line\n+another\n'
    + 'diff --git a/gone.cs b/gone.cs\n--- a/gone.cs\n+++ /dev/null\n'
    + '@@ -1 +0,0 @@\n-class Gone {}\n';

test('parseDiff: a deleted file keeps its removed lines', () => {
    const gone = D.parseDiff(DIFF)['gone.cs'];
    assert.equal(gone.deleted, true);
    assert.deepEqual(gone.removed, ['class Gone {}']);
    assert.deepEqual(gone.hunks, []);
});

test('parseDiff: SQL comment lines are not file headers', () => {
    const diff = 'diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n'
        + '@@ -1,2 +1,2 @@\n--- keep in sync with LegacyView\n-select 1;\n+++ counter\n+select 2;\n';
    const files = D.parseDiff(diff);
    assert.deepEqual(files['q.sql'].removed, ['-- keep in sync with LegacyView', 'select 1;']);
    assert.deepEqual(files['q.sql'].added, ['++ counter', 'select 2;']);
    assert.deepEqual(Object.keys(files), ['q.sql']);
});

test('declaredNames: finds declarations and method signatures', () => {
    const names = D.declaredNames([
        'public async Task<Charge> CreateCharge(int id)',
        'export function buildWatchQuery(x) {',
        'class RetryPolicy:',
    ]);
    for (const n of ['CreateCharge', 'buildWatchQuery', 'RetryPolicy']) assert.ok(names.has(n), n);
});

test('declaredNames: plain words are dropped', () => {
    assert.equal(D.declaredNames(['const first = 1;', 'let second;']).size, 0);
});

test('vanishedCandidates: keeps symbols, drops words', () => {
    const got = D.vanishedCandidates(
        ['var policy = LegacyRetryPolicy.Create(max_attempts);', '// This value is returned'],
        ['var policy = RetryPolicy.Create(maxAttempts);'],
    );
    assert.ok(got.has('LegacyRetryPolicy'));
    assert.ok(got.has('max_attempts'));
    assert.ok(!got.has('policy'));
    assert.ok(!got.has('Create'));
    assert.ok(!got.has('value'));
});

test('vanishedCandidates: capitalised prose words are not symbols', () => {
    assert.equal(D.vanishedCandidates(['// Include one file. Safe to drop.'], []).size, 0);
});

test('isGenericName: shared file names', () => {
    for (const n of ['README.md', 'index.ts', 'utils.ts', '__init__.py']) assert.ok(D.isGenericName(n), n);
    assert.ok(!D.isGenericName('ChargeService.cs'));
});

test('batches stay under the limit and keep order', () => {
    const items = Array.from({ length: 5000 }, (_, i) => `src/dir/file${String(i).padStart(5, '0')}.cs`);
    const chunks = [...D.batches(items, 1000)];
    assert.ok(chunks.length > 1);
    assert.deepEqual(chunks.flat(), items);
    for (const c of chunks) assert.ok(c.reduce((n, x) => n + x.length + 1, 0) <= 1000);
});

test('commentBlocks: consecutive lines collapse', () => {
    assert.deepEqual(D.commentBlocks([[3, '// a'], [4, '// b'], [9, '/** c */']]), ['L3-4: a b', 'L9: c']);
});

// ------------------------------------------------- end to end on a temp repo

// A repo where a rename leaves a comment and a doc behind. Returns its path; the branch
// `feature` has an uncommitted edit of src/Charge.cs.
function renameRepo(tmp) {
    const r = path.join(tmp, 'repo');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    write(r, 'docs/design.md', 'Charges go through `LegacyRetryPolicy` (3 attempts).\n');
    write(r, 'src/Other.cs', '// Uses LegacyRetryPolicy under the hood\nclass Other {}\n');
    write(r, 'src/Charge.cs', 'class Charge {\n    // Retries 3 times via LegacyRetryPolicy\n    void Run() { LegacyRetryPolicy.Go(3); }\n}\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'init');
    sh(r, 'checkout', '-qb', 'feature');
    write(r, 'src/Charge.cs', 'class Charge {\n    // Retries 3 times via LegacyRetryPolicy\n    void Run() { RetryPolicy.Go(5); }\n}\n');
    return r;
}

const gather = (r, extra = {}) => D.gather(r, { base: 'main', context: 5, prInfo: NO_PR, ...extra });

test('gather: finds the comment, the vanished symbol and the doc', () => withTmp((tmp) => {
    const b = gather(renameRepo(tmp));
    assert.deepEqual(b.changedFiles, ['src/Charge.cs']);
    assert.ok(b.comments['src/Charge.cs'].map(([n]) => n).includes(2));
    const hits = new Set(b.vanished.LegacyRetryPolicy.map(([p]) => p));
    assert.deepEqual(hits, new Set(['src/Charge.cs', 'src/Other.cs', 'docs/design.md']));
    assert.ok(b.pr.error);
    assert.ok(D.render(b).includes('## 4. PR description'));
    assert.deepEqual(b.uncommitted, ['src/Charge.cs']);
}));

test('gather: a symbol moved to an untracked file is not vanished', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    write(r, 'src/Legacy.cs', 'class Moved { void X() { LegacyRetryPolicy.Go(1); } }\n');
    const b = gather(r);
    assert.ok(!('LegacyRetryPolicy' in b.vanished));
    assert.deepEqual(b.untracked, ['src/Legacy.cs']);
}));

test('render: the header counts untracked files separately', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    write(r, 'src/New.cs', 'class New {}\n');
    assert.ok(D.render(gather(r)).split('\n')[1].includes('1 changed file, 1 untracked'));
}));

test('gather: truncated vanished candidates are reported', () => withTmp((tmp) => {
    const b = gather(renameRepo(tmp), { maxVanished: 0 });
    assert.equal(b.vanishedChecked, 0);
    assert.equal(b.vanishedTotal, 1); // LegacyRetryPolicy
    assert.ok(D.render(b).includes('truncated: checked 0 of 1'));
}));

test('gather: no truncation notice when everything was checked', () => withTmp((tmp) => {
    const b = gather(renameRepo(tmp));
    assert.equal(b.vanishedChecked, b.vanishedTotal);
    assert.ok(!D.render(b).includes('truncated'));
}));

// Drops setUp's uncommitted edit and goes back to main, so a test can commit files the feature
// branch then deletes.
function backToMain(r) {
    sh(r, 'checkout', '-q', '--', 'src/Charge.cs');
    sh(r, 'checkout', '-q', 'main');
}

test('gather: a symbol in a deleted file is vanished', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    backToMain(r);
    write(r, 'src/Gone.cs', 'class GoneThing {}\n');
    write(r, 'src/Uses.cs', '// uses GoneThing\nclass Uses {}\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'add gone');
    sh(r, 'checkout', '-qB', 'feature');
    sh(r, 'rm', '-q', 'src/Gone.cs');
    sh(r, 'commit', '-qm', 'remove gone');
    assert.equal(sh(r, 'diff', '--name-only', 'main'), 'src/Gone.cs\n');
    const b = gather(r);
    assert.deepEqual(new Set(b.vanished.GoneThing.map(([p]) => p)), new Set(['src/Uses.cs']));
    assert.ok(!b.changedFiles.includes('src/Gone.cs'));
    assert.deepEqual(b.deleted, ['src/Gone.cs']);
}));

test('gather: a deleted path matches whole names only', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    backToMain(r);
    write(r, 'docs/design.md', 'See Charge.cs for retries.\nAlso SubCharge.cs and my-Charge.cs.\n');
    sh(r, 'commit', '-qam', 'doc');
    sh(r, 'checkout', '-qB', 'feature');
    sh(r, 'rm', '-q', 'src/Charge.cs');
    const b = gather(r);
    assert.deepEqual(b.deleted, ['src/Charge.cs']);
    assert.deepEqual(b.vanished['path:src/Charge.cs'].map(([, n]) => n), [1]);
}));

test('gather: a generic deleted name only matches the full path', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    backToMain(r);
    write(r, 'src/utils.ts', 'export const x = 1;\n');
    write(r, 'docs/design.md', 'Shared helpers live in utils.ts and string-utils.ts.\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'utils');
    sh(r, 'checkout', '-qB', 'feature');
    sh(r, 'rm', '-q', 'src/utils.ts');
    const b = gather(r);
    assert.deepEqual(b.deleted, ['src/utils.ts']);
    assert.ok(!('path:src/utils.ts' in b.vanished));
}));

// ----------------------------------------- exclusions come from the manifest

// A household: a meta repo at the root, a service with its own ADR home, a team KB.
function household(tmp) {
    const hh = path.join(tmp, 'hh');
    fs.mkdirSync(hh);
    write(hh, 'household.json', JSON.stringify({
        meta_repo: 'hh',
        knowledge_base: 'kb',
        adr: { localDir: 'docs/adr', sharedDir: 'adrs' },
        repos: [{ name: 'svc', adrDir: 'docs/decisions-log' }, { name: 'kb' }],
    }));
    for (const dir of [hh, path.join(hh, 'svc'), path.join(hh, 'kb')]) {
        fs.mkdirSync(dir, { recursive: true });
        sh(dir, 'init', '-q', '-b', 'main');
    }
    fs.mkdirSync(path.join(hh, 'kb', 'knowledge'));
    return hh;
}

test('resolveExclusions: a service takes its ADR home from the manifest', () => withTmp((tmp) => {
    const hh = household(tmp);
    assert.deepEqual(D.resolveExclusions(path.join(hh, 'svc')), { adr: ['docs/decisions-log'], kb: [] });
}));

test('resolveExclusions: a linked worktree resolves like its repository', () => withTmp((tmp) => {
    const hh = household(tmp);
    const svc = path.join(hh, 'svc');
    write(svc, 'README.md', 'x\n');
    sh(svc, 'add', '.');
    sh(svc, 'commit', '-qm', 'init');
    const wt = path.join(tmp, 'elsewhere');
    sh(svc, 'worktree', 'add', '-q', '-b', 'topic', wt);
    // Outside the household the worktree sees no manifest, so only the default home applies.
    assert.deepEqual(D.resolveExclusions(wt), { adr: ['docs/adr'], kb: [] });
    const inside = path.join(svc, '.worktrees', 'topic');
    sh(svc, 'worktree', 'add', '-q', '-b', 'topic2', inside);
    assert.deepEqual(D.resolveExclusions(inside), { adr: ['docs/decisions-log'], kb: [] });
}));

test('resolveExclusions: the team KB keeps its docs and skips its ADR home', () => withTmp((tmp) => {
    const hh = household(tmp);
    assert.deepEqual(D.resolveExclusions(path.join(hh, 'kb')), { adr: ['docs/adr', 'knowledge/adrs'], kb: [] });
}));

test('resolveExclusions: the meta repo skips the knowledge base checked out inside it', () => withTmp((tmp) => {
    const hh = household(tmp);
    // A KB that lives inside the meta repo, as in a manifest with `"knowledge_base": "lore"`.
    const manifest = JSON.parse(fs.readFileSync(path.join(hh, 'household.json'), 'utf8'));
    manifest.knowledge_base = 'lore';
    write(hh, 'household.json', JSON.stringify(manifest));
    fs.mkdirSync(path.join(hh, 'lore', 'knowledge'), { recursive: true });
    assert.deepEqual(D.resolveExclusions(hh), { adr: ['docs/adr', 'lore/knowledge/adrs'], kb: ['lore'] });
}));

test('resolveExclusions: a single repo reads .lorekeeper/config.json', () => withTmp((tmp) => {
    const r = path.join(tmp, 'solo');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    write(r, '.lorekeeper/config.json', JSON.stringify({ knowledgeBasePath: 'handbook', adr: { localDir: 'decisions' } }));
    fs.mkdirSync(path.join(r, 'handbook', 'knowledge'), { recursive: true });
    assert.deepEqual(D.resolveExclusions(r), { adr: ['decisions', 'handbook/knowledge/adrs'], kb: ['handbook'] });
}));

test('resolveExclusions: no manifest and no config falls back to the default ADR home', () => withTmp((tmp) => {
    const r = path.join(tmp, 'plain');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    assert.deepEqual(D.resolveExclusions(r), { adr: ['docs/adr'], kb: [] });
}));

test('gather: records in the manifest ADR home are not reported, other folders are', () => withTmp((tmp) => {
    const hh = household(tmp);
    const svc = path.join(hh, 'svc');
    write(svc, 'src/Charge.cs', 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n');
    write(svc, 'docs/decisions-log/0001-retry.md', 'We use LegacyRetryPolicy.\n');
    write(svc, 'docs/adr/design.md', 'LegacyRetryPolicy lives here, in a folder this manifest does not treat as ADRs.\n');
    write(svc, 'docs/design.md', 'Charges retry through LegacyRetryPolicy.\n');
    sh(svc, 'add', '.');
    sh(svc, 'commit', '-qm', 'init');
    sh(svc, 'checkout', '-qb', 'feature');
    write(svc, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\n');
    const b = D.gather(svc, { base: 'main', prInfo: NO_PR });
    const where = new Set(b.vanished.LegacyRetryPolicy.map(([p]) => p));
    assert.deepEqual(where, new Set(['docs/adr/design.md', 'docs/design.md']));
    assert.ok(D.render(b).includes('`docs/decisions-log/`'));
}));

test('gather: a knowledge base inside the repo is skipped', () => withTmp((tmp) => {
    const r = path.join(tmp, 'solo');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    write(r, '.lorekeeper/config.json', JSON.stringify({ knowledgeBasePath: 'handbook' }));
    write(r, 'handbook/knowledge/design.md', 'Uses LegacyRetryPolicy.\n');
    write(r, 'src/Charge.cs', 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n');
    write(r, 'docs/design.md', 'Uses LegacyRetryPolicy.\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'init');
    sh(r, 'checkout', '-qb', 'feature');
    write(r, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\n');
    const b = D.gather(r, { base: 'main', prInfo: NO_PR });
    assert.deepEqual(b.vanished.LegacyRetryPolicy.map(([p]) => p), ['docs/design.md']);
}));

// ------------------------------------------------------------------ the CLI

test('CLI: prints the bundle and exits 0; a bad flag exits 2', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    const script = path.join(PLUGIN_ROOT, 'scripts', 'drift-check.js');
    const ok = spawnSync('node', [script, '--repo', r, '--base', 'main', '--no-pr', '--json'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(ok.stdout).changedFiles, ['src/Charge.cs']);
    const text = spawnSync('node', [script, '--repo', r, '--base', 'main', '--no-pr'], { encoding: 'utf8' });
    assert.ok(text.stdout.startsWith('# Drift candidates'));
    const bad = spawnSync('node', [script, '--nope'], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    const notGit = spawnSync('node', [script, '--repo', tmp], { encoding: 'utf8' });
    assert.equal(notGit.status, 2);
}));

// ---------------------------------------------------- the skill and its wiring

function read(...p) {
    return fs.readFileSync(path.join(PLUGIN_ROOT, ...p), 'utf8');
}

function frontmatterName(text) {
    const m = /^---\n(?:[^\n]*\n)*?name: (\S+)/.exec(text);
    return m && m[1];
}

test('the skill, its Codex wrapper and its script exist and agree on the name', () => {
    assert.equal(frontmatterName(read('skills', 'drift-check', 'SKILL.md')), 'drift-check');
    assert.equal(frontmatterName(read('skills', 'lore-drift-check', 'SKILL.md')), 'lore-drift-check');
    assert.ok(read('skills', 'lore-drift-check', 'SKILL.md').includes('../../skills/drift-check/SKILL.md'));
    assert.ok(read('skills', 'drift-check', 'SKILL.md').includes('scripts/drift-check.js'));
    assert.ok(fs.existsSync(path.join(PLUGIN_ROOT, 'scripts', 'drift-check.js')));
});

test('drift-check stays manual: no hook, router row, command or review step names it', () => {
    const files = [
        ['hooks', 'load-standards-reminder.sh'], ['hooks', 'hooks.json'],
        ['skills', 'reviewing-changes', 'SKILL.md'], ['commands', 'review.md'],
        ['skills', 'lore-review', 'SKILL.md'],
    ];
    for (const f of files) assert.ok(!/drift-check/.test(read(...f)), f.join('/'));
    assert.ok(!fs.existsSync(path.join(PLUGIN_ROOT, 'commands', 'drift-check.md')));
});
