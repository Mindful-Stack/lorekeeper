'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const D = require('../drift-check');

const PLUGIN_ROOT = path.resolve(__dirname, '../..');
// The resolved prefixes without the provenance note.
const ex = (r) => { const { adr, kb } = D.resolveExclusions(r); return { adr, kb }; };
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
    assert.deepEqual(ex(path.join(hh, 'svc')), { adr: ['docs/decisions-log'], kb: [] });
}));

test('resolveExclusions: a linked worktree resolves like its repository', () => withTmp((tmp) => {
    const hh = household(tmp);
    const svc = path.join(hh, 'svc');
    write(svc, 'README.md', 'x\n');
    sh(svc, 'add', '.');
    sh(svc, 'commit', '-qm', 'init');
    const wt = path.join(tmp, 'elsewhere');
    sh(svc, 'worktree', 'add', '-q', '-b', 'topic', wt);
    // Outside the household the worktree still reads the manifest through its main worktree.
    assert.deepEqual(ex(wt), { adr: ['docs/decisions-log'], kb: [] });
    const inside = path.join(svc, '.worktrees', 'topic');
    sh(svc, 'worktree', 'add', '-q', '-b', 'topic2', inside);
    assert.deepEqual(ex(inside), { adr: ['docs/decisions-log'], kb: [] });
}));

test('resolveExclusions: the team KB keeps its docs and skips its ADR home', () => withTmp((tmp) => {
    const hh = household(tmp);
    assert.deepEqual(ex(path.join(hh, 'kb')), { adr: ['docs/adr', 'knowledge/adrs'], kb: [] });
}));

test('resolveExclusions: the meta repo skips the knowledge base checked out inside it', () => withTmp((tmp) => {
    const hh = household(tmp);
    // A KB that lives inside the meta repo, as in a manifest with `"knowledge_base": "lore"`.
    const manifest = JSON.parse(fs.readFileSync(path.join(hh, 'household.json'), 'utf8'));
    manifest.knowledge_base = 'lore';
    write(hh, 'household.json', JSON.stringify(manifest));
    fs.mkdirSync(path.join(hh, 'lore', 'knowledge'), { recursive: true });
    assert.deepEqual(ex(hh), { adr: ['docs/adr', 'lore/knowledge/adrs'], kb: ['lore'] });
}));

test('resolveExclusions: a single repo reads .lorekeeper/config.json', () => withTmp((tmp) => {
    const r = path.join(tmp, 'solo');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    write(r, '.lorekeeper/config.json', JSON.stringify({ knowledgeBasePath: 'handbook', adr: { localDir: 'decisions' } }));
    fs.mkdirSync(path.join(r, 'handbook', 'knowledge'), { recursive: true });
    assert.deepEqual(ex(r), { adr: ['decisions', 'handbook/knowledge/adrs'], kb: ['handbook'] });
}));

test('resolveExclusions: no manifest and no config falls back to the default ADR home', () => withTmp((tmp) => {
    const r = path.join(tmp, 'plain');
    fs.mkdirSync(r);
    sh(r, 'init', '-q', '-b', 'main');
    assert.deepEqual(ex(r), { adr: ['docs/adr'], kb: [] });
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

function gatherStub() {
    return { repo: '/r', base: 'main', mergeBase: 'abc', changedFiles: [], untracked: [], uncommitted: [], comments: {}, vanished: {}, docs: {}, vanishedChecked: 0, vanishedTotal: 0, pr: { error: 'x' } };
}

// ------------------------------------------------------------ end-to-end cases

// A one-commit repo on `main` with the given files, then a `feature` branch.
function repoWith(tmp, files, name = 'repo') {
    const r = path.join(tmp, name);
    fs.mkdirSync(r, { recursive: true });
    sh(r, 'init', '-q', '-b', 'main');
    for (const [f, text] of Object.entries(files)) write(r, f, text);
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'init');
    sh(r, 'checkout', '-qb', 'feature');
    return r;
}

test('gather: CRLF files are searched like LF files', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/Charge.cs': 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\r\n',
        'docs/design.md': 'Charges retry through LegacyRetryPolicy.\r\nOther prose.\r\n',
    });
    write(r, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\r\n');
    const b = gather(r);
    assert.deepEqual(b.vanished.LegacyRetryPolicy, [['docs/design.md', 1, 'Charges retry through LegacyRetryPolicy.']]);
}));

test('gather: a symbol a CRLF code file still calls is not vanished', () => withTmp((tmp) => {
    // B.cs calls MovedThing on main already, so it is neither new nor part of the diff.
    const r = repoWith(tmp, {
        'src/A.cs': 'class A { void Run() { MovedThing.Go(); } }\r\n',
        'src/B.cs': 'class B { void Run() { MovedThing.Go(); } }\r\n',
        'docs/design.md': 'See MovedThing.\r\n',
    });
    write(r, 'src/A.cs', 'class A { void Run() { } }\r\n');
    assert.ok(!('MovedThing' in gather(r).vanished));
    // Once the last caller goes too, the doc is reported.
    write(r, 'src/B.cs', 'class B { void Run() { } }\r\n');
    assert.deepEqual(gather(r).vanished.MovedThing.map(([p]) => p), ['docs/design.md']);
}));

test('gather: section 3 lists a living doc that names a changed file', () => withTmp((tmp) => {
    // No declarations in the file, so only its name can lead to the doc.
    const r = repoWith(tmp, {
        'src/ChargeService.cs': 'x = 1;\n',
        'docs/design.md': 'The ChargeService retries.\nUnrelated line.\n',
    });
    write(r, 'src/ChargeService.cs', 'x = 2;\n');
    const b = gather(r);
    assert.deepEqual(b.docs['docs/design.md'], [[1, 'ChargeService', 'The ChargeService retries.']]);
}));

test('gather: the PR base branch is used when --base is not given', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'a.txt': '1\n' });
    sh(r, 'checkout', '-q', 'main');
    sh(r, 'checkout', '-qb', 'develop');
    write(r, 'src/OnDevelop.cs', 'x = 1;\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'develop work');
    sh(r, 'checkout', '-qb', 'topic');
    write(r, 'src/OnTopic.cs', 'x = 1;\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'topic work');
    const b = D.gather(r, { prInfo: () => ({ baseRefName: 'develop', number: 1, title: 't', url: 'u', body: '' }) });
    assert.equal(b.base, 'develop');
    assert.deepEqual(b.changedFiles, ['src/OnTopic.cs']);
}));

test('gather: origin/<base> wins over a local <base> that moved on', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'a.txt': '1\n' });
    const old = sh(r, 'rev-parse', 'HEAD').trim();
    sh(r, 'checkout', '-q', 'main');
    write(r, 'src/Landed.cs', 'x = 1;\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'landed');
    sh(r, 'checkout', '-qb', 'topic');
    write(r, 'src/Mine.cs', 'x = 1;\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'mine');
    sh(r, 'update-ref', 'refs/remotes/origin/main', old);
    const b = gather(r);
    assert.equal(b.base, 'origin/main');
    assert.deepEqual(b.changedFiles, ['src/Landed.cs', 'src/Mine.cs']);
}));

test('gather: a renamed file is looked up by its old path and listed under its new one', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/Charge.cs': 'class Charge {\n    int a = 1;\n    int b = 2;\n    int c = 3;\n}\n',
        'docs/design.md': 'Retries live in src/Charge.cs.\nThe Payment flow retries.\n',
    });
    sh(r, 'mv', 'src/Charge.cs', 'src/Payment.cs');
    const b = gather(r);
    assert.deepEqual(b.renamedOrDeleted.map((x) => x[0][0]), ['R']);
    assert.deepEqual(b.vanished['path:src/Charge.cs'].map(([p]) => p), ['docs/design.md']);
    // A content-preserving rename has no ---/+++ headers; the destination still counts.
    assert.deepEqual(b.changedFiles, ['src/Payment.cs']);
    assert.deepEqual(b.docs['docs/design.md'], [[2, 'Payment', 'The Payment flow retries.']]);
}));

test('gather: lines of an untracked file count as added', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/A.cs': 'class A { void Run() { } }\n',
        'docs/design.md': 'See FreshThing.\n',
    });
    assert.deepEqual(gather(r).docs, Object.create(null));
    write(r, 'src/B.cs', 'class FreshThing { }\n');
    const b = gather(r);
    assert.deepEqual(b.docs['docs/design.md'].map(([n, sym]) => [n, sym]), [[1, 'FreshThing']]);
    assert.deepEqual(b.untracked, ['src/B.cs']);
}));

test('render: the working-tree block appears only with uncommitted or untracked work', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    write(r, 'src/A.cs', 'x = 2;\n');
    write(r, 'src/New.cs', 'x = 1;\n');
    const dirty = D.render(gather(r));
    assert.ok(dirty.includes('**Working-tree changes**'));
    assert.ok(!dirty.includes('Not pushed'));
    assert.ok(dirty.includes('- uncommitted: src/A.cs'));
    assert.ok(dirty.includes('- untracked (new): src/New.cs'));
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'work');
    assert.ok(!D.render(gather(r)).includes('Working-tree changes'));
}));

test('gather: --context widens or narrows the comment window', () => withTmp((tmp) => {
    const body = (v) => `${v}\n${'x = 0;\n'.repeat(8)}// far comment\n`;
    const r = repoWith(tmp, { 'src/A.cs': body('x = 1;') });
    write(r, 'src/A.cs', body('x = 2;'));
    assert.equal(gather(r, { context: 2 }).comments['src/A.cs'], undefined);
    assert.deepEqual(gather(r, { context: 10 }).comments['src/A.cs'].map(([n]) => n), [10]);
}));

test('gather: --pr is handed to the PR lookup', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    let asked;
    D.gather(r, { base: 'main', pr: 7, prInfo: (root, pr) => { asked = pr; return { error: 'stub' }; } });
    assert.equal(asked, 7);
}));

test('gather: files named like Object.prototype members work', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'docs/design.md': 'Mentions `constructor` and `__proto__`.\n' });
    sh(r, 'checkout', '-q', 'main');
    write(r, 'constructor', '// old note\nx = 1;\n');
    write(r, '__proto__', 'x = 1;\n');
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'odd names');
    sh(r, 'checkout', '-qb', 'topic');
    write(r, 'constructor', '// old note\nx = 2;\n');
    write(r, '__proto__', 'x = 2;\n');
    const b = gather(r);
    assert.deepEqual(b.changedFiles, ['__proto__', 'constructor']);
    assert.equal(JSON.parse(JSON.stringify(b)).changedFiles.length, 2);
}));

test('gather: identifiers with non-ASCII letters are whole names', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/A.ts': 'export function hämtaAnsökanData() { return 1; }\n',
        'docs/design.md': 'Calls hämtaAnsökanData first. Not hämtaAnsökanDataX.\n',
    });
    write(r, 'src/A.ts', 'export function other() { return 1; }\n');
    const b = gather(r);
    assert.deepEqual(b.vanished['hämtaAnsökanData'].map(([p, n]) => `${p}:${n}`), ['docs/design.md:1']);
    assert.ok(D.vanishedCandidates(['hämtaAnsökanData()'], []).has('hämtaAnsökanData'));
}));

test('gather: a path with spaces and non-ASCII letters is read as written', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/Mina ärenden.cs': 'x = 1;\n' });
    write(r, 'src/Mina ärenden.cs', 'x = 2;\n');
    assert.deepEqual(gather(r).changedFiles, ['src/Mina ärenden.cs']);
}));

test('resolveExclusions: a KB worktree inside the household skips its own ADR home', () => withTmp((tmp) => {
    const hh = household(tmp);
    const kb = path.join(hh, 'kb');
    write(kb, 'README.md', 'x\n');
    sh(kb, 'add', '.');
    sh(kb, 'commit', '-qm', 'init');
    const wt = path.join(kb, '.worktrees', 'x');
    sh(kb, 'worktree', 'add', '-q', '-b', 'x', wt);
    assert.deepEqual(ex(wt), { adr: ['docs/adr', 'knowledge/adrs'], kb: [] });
}));

test('resolveExclusions: shared_knowledge_bases are skipped too', () => withTmp((tmp) => {
    const hh = household(tmp);
    const manifest = JSON.parse(fs.readFileSync(path.join(hh, 'household.json'), 'utf8'));
    manifest.shared_knowledge_bases = ['common'];
    write(hh, 'household.json', JSON.stringify(manifest));
    fs.mkdirSync(path.join(hh, 'common', 'knowledge'), { recursive: true });
    assert.deepEqual(ex(hh), { adr: ['common/knowledge/adrs', 'docs/adr', 'kb/knowledge/adrs'], kb: ['common', 'kb'] });
}));

test('resolveExclusions: the repo is found by its remote when the directory name differs', () => withTmp((tmp) => {
    const hh = household(tmp);
    const manifest = JSON.parse(fs.readFileSync(path.join(hh, 'household.json'), 'utf8'));
    manifest.repos[0].url = 'git@github.com:acme/renamed.git';
    write(hh, 'household.json', JSON.stringify(manifest));
    fs.renameSync(path.join(hh, 'svc'), path.join(hh, 'svc-clone'));
    sh(path.join(hh, 'svc-clone'), 'remote', 'add', 'origin', 'https://github.com/acme/renamed.git');
    assert.deepEqual(ex(path.join(hh, 'svc-clone')), { adr: ['docs/decisions-log'], kb: [] });
}));

// ------------------------------------------------------------------ the CLI

test('CLI: --pr reaches the PR lookup as a number', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    let asked;
    const out = [];
    const write0 = process.stdout.write;
    process.stdout.write = (x) => { out.push(x); return true; };
    let code;
    try {
        code = D.main(['--repo', r, '--base', 'main', '--pr', '7'], { prInfo: (root, pr) => { asked = pr; return { error: 'stub' }; } });
    } finally {
        process.stdout.write = write0;
    }
    assert.equal(code, 0);
    assert.strictEqual(asked, 7);
    assert.deepEqual(D.parseArgs(['--pr=7', '--context', '3']), { pr: '7', context: '3' });
}));

test('resolveExclusions: a meta-repo worktree outside the household carries its own manifest and KB', () => withTmp((tmp) => {
    const hh = household(tmp);
    const manifest = JSON.parse(fs.readFileSync(path.join(hh, 'household.json'), 'utf8'));
    manifest.knowledge_base = 'lore';
    write(hh, 'household.json', JSON.stringify(manifest));
    write(hh, 'lore/knowledge/node.md', 'x\n');
    sh(hh, 'add', 'household.json', 'lore');
    sh(hh, 'commit', '-qm', 'init');
    const wt = path.join(tmp, 'wt');
    sh(hh, 'worktree', 'add', '-q', '-b', 'topic', wt);
    assert.deepEqual(ex(wt), { adr: ['docs/adr', 'lore/knowledge/adrs'], kb: ['lore'] });
}));

test('CLI: prints the bundle and exits 0; a bad flag exits 2', () => withTmp((tmp) => {
    const r = renameRepo(tmp);
    const script = path.join(PLUGIN_ROOT, 'scripts', 'drift-check.js');
    const text = spawnSync('node', [script, '--repo', r, '--base', 'main', '--no-pr'], { encoding: 'utf8' });
    assert.equal(text.status, 0, text.stderr);
    assert.ok(text.stdout.startsWith('# Drift candidates'));
    assert.ok(text.stdout.includes('src/Charge.cs'));
    assert.equal(spawnSync('node', [script, '--repo', r, '--json'], { encoding: 'utf8' }).status, 2, '--json is gone');
    const bad = spawnSync('node', [script, '--nope'], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    for (const args of [['--context', 'x'], ['--pr', '12abc'], ['--pr=-1'], ['--context=']]) {
        const r2 = spawnSync('node', [script, '--repo', r, ...args], { encoding: 'utf8' });
        assert.equal(r2.status, 2, args.join(' '));
        assert.ok(r2.stderr.includes('usage:'), args.join(' '));
    }
    const eq = spawnSync('node', [script, `--repo=${r}`, '--base=main', '--no-pr', '--context=3'], { encoding: 'utf8' });
    assert.equal(eq.status, 0, eq.stderr);
    const help = spawnSync('node', [script, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.ok(help.stdout.startsWith('usage:'));
    const notGit = spawnSync('node', [script, '--repo', tmp], { encoding: 'utf8' });
    assert.equal(notGit.status, 2);
}));

// ------------------------------------------------- safety and git edge cases

// 1. Symlinks are never followed.
test('gather: symlinks to files outside the checkout are never read', () => withTmp((tmp) => {
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.cs'), '// SECRETCOMMENT one\n// SECRETCOMMENT two\nclass X {}\n');
    fs.writeFileSync(path.join(outside, 'secret.md'), 'SECRETDOC names src/Gone.cs and LegacyRetryPolicy\n');
    const r = repoWith(tmp, {
        'src/Leak.cs': 'class Leak {}\n',
        'src/Gone.cs': 'class Gone {}\n',
        'src/Charge.cs': 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n',
    });
    // A tracked source file replaced by a symlink, a tracked doc that is a symlink, and
    // untracked symlinks, all pointing outside.
    fs.rmSync(path.join(r, 'src/Leak.cs'));
    fs.symlinkSync(path.join(outside, 'secret.cs'), path.join(r, 'src/Leak.cs'));
    fs.mkdirSync(path.join(r, 'docs'));
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(r, 'docs/design.md'));
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'links');
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(r, 'docs/untracked-design.md'));
    fs.symlinkSync(path.join(outside, 'secret.cs'), path.join(r, 'src/Untracked.cs'));
    fs.symlinkSync(outside, path.join(r, 'docs/linkdir'));
    sh(r, 'rm', '-q', 'src/Gone.cs');
    write(r, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\n');
    const b = gather(r, { context: 50 });
    assert.ok(b.changedFiles.includes('src/Leak.cs'));
    const all = JSON.stringify(b) + D.render(b);
    assert.ok(!all.includes('SECRET'), all);
}));

// 2. Removed symbols are seeded from code and each surviving match is classified.
test('gather: prose that mentions a removed symbol does not hide it', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/Charge.cs': 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n',
        'docs/design.md': 'Charges retry through LegacyRetryPolicy.\n',
    });
    // The branch removes the call but adds the name in a comment and an ADR.
    write(r, 'src/Charge.cs', '// LegacyRetryPolicy is gone\nclass Charge { void Run() { RetryPolicy.Go(5); } }\n');
    write(r, 'docs/adr/0001-retry.md', 'We dropped LegacyRetryPolicy.\n');
    const b = gather(r);
    assert.ok('LegacyRetryPolicy' in b.vanished, JSON.stringify(b.vanished));
    assert.ok(b.vanished.LegacyRetryPolicy.some(([p]) => p === 'docs/design.md'));
}));

test('gather: a live call with a trailing comment keeps the symbol alive', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/A.cs': 'class A { void Run() { LegacyRetryPolicy.Go(); } }\n',
        'src/B.cs': 'class B {\n    void Run() { LegacyRetryPolicy.Go(); // retry\n    }\n}\n',
        'docs/design.md': 'See LegacyRetryPolicy.\n',
    });
    write(r, 'src/A.cs', 'class A { void Run() { } }\n');
    assert.ok(!('LegacyRetryPolicy' in gather(r).vanished));
}));

test('gather: a symbol removed only from prose is not a candidate', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'docs/design.md': 'Uses OldDocThing.\n',
        'docs/other.md': 'Also OldDocThing.\n',
        'src/A.cs': 'class A {\n    // talks to OldCommentThing\n}\n',
    });
    write(r, 'docs/design.md', 'Uses something else.\n');
    write(r, 'src/A.cs', 'class A {\n}\n');
    const b = gather(r);
    assert.equal(b.vanishedTotal, 0, JSON.stringify(b.vanished));
}));

// 3. The inventory comes from name-status.
test('gather: empty and binary files are in the inventory', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    write(r, 'src/Empty.cs', '');
    fs.writeFileSync(path.join(r, 'logo.png'), Buffer.from([0x89, 0x50, 0, 0, 1, 2, 3]));
    sh(r, 'add', '.');
    sh(r, 'commit', '-qm', 'empty and binary');
    assert.deepEqual(gather(r).changedFiles, ['logo.png', 'src/Empty.cs']);
}));

// 4. Paths are NUL-delimited and literal.
test('gather: a doc named docs/api:v2.md is searched', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/Charge.cs': 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n',
        'docs/api:v2.md': 'Charges retry through LegacyRetryPolicy.\n',
        'src/ChargeService.cs': 'x = 1;\n',
        'docs/api:v3.md': 'The ChargeService retries.\n',
    });
    write(r, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\n');
    write(r, 'src/ChargeService.cs', 'x = 2;\n');
    const b = gather(r);
    assert.deepEqual(b.vanished.LegacyRetryPolicy.map(([p]) => p), ['docs/api:v2.md']);
    assert.deepEqual(b.docs['docs/api:v3.md'], [[1, 'ChargeService', 'The ChargeService retries.']]);
}));

test('gather: paths git quotes in a patch are decoded', () => withTmp((tmp) => {
    const name = 'src/Quo"te\tTab.cs';
    const r = repoWith(tmp, { [name]: '// about the value\nx = 1;\n' });
    write(r, name, '// about the value\nx = 2;\n');
    const b = gather(r);
    assert.deepEqual(b.changedFiles, [name]);
    assert.deepEqual(b.comments[name], [[1, '// about the value']]);
    assert.deepEqual(b.uncommitted, [name]);
}));

test('unquotePath: C-quoted git paths', () => {
    assert.equal(D.unquotePath('"a/b\\tc\\"d\\\\e"'), 'a/b\tc"d\\e');
    assert.equal(D.unquotePath('"\\303\\244.cs"'), 'ä.cs');
    assert.equal(D.unquotePath('plain/path.cs'), 'plain/path.cs');
});

// 5. PR-body verification is against the PR head, not local HEAD.
test('render: a clean checkout ahead of the PR head says so', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    write(r, 'src/A.cs', 'x = 2;\n');
    sh(r, 'commit', '-qam', 'pushed');
    const pushed = sh(r, 'rev-parse', 'HEAD').trim();
    write(r, 'src/A.cs', 'x = 3;\n');
    sh(r, 'commit', '-qam', 'local only');
    const pr = () => ({ number: 9, title: 't', url: 'u', body: 'b', baseRefName: 'main', headRefOid: pushed });
    const out = D.render(D.gather(r, { prInfo: pr }));
    assert.ok(!out.includes('Working-tree changes'), out);
    assert.ok(out.includes(`PR head ${pushed.slice(0, 12)}`), out);
    assert.ok(out.includes('gh pr diff 9'), out);
    // Once local HEAD is the PR head the note goes away.
    sh(r, 'reset', '-q', '--hard', pushed);
    assert.ok(!D.render(D.gather(r, { prInfo: pr })).includes('PR head'));
}));

test('the skill checks the PR body against the PR head, not local HEAD', () => {
    const skill = read('skills', 'drift-check', 'SKILL.md');
    assert.ok(!skill.includes('origin/<base>...HEAD'));
    assert.ok(skill.includes('gh pr diff <number>'));
    assert.ok(skill.includes('Working-tree changes'));
});

// ------------------------------------------------------ comments inside code

test('codePart: trailing comment markers follow the language, outside strings', () => {
    assert.equal(D.codePart('SELECT 1; -- LegacySqlPolicy is gone', '.sql').trim(), 'SELECT 1;');
    assert.equal(D.codePart('x = 1 --[[ note', '.lua').trim(), 'x = 1');
    assert.equal(D.codePart('run(); //LegacyThing', '.ts').trim(), 'run();');
    assert.equal(D.codePart('run(" // "); LegacyRetryPolicy.Go();', '.cs'), 'run(" // "); LegacyRetryPolicy.Go();');
    assert.equal(D.codePart("x = '# not a comment' # real", '.py').trim(), "x = '# not a comment'");
    assert.equal(D.codePart('s = "a\\" // b" // c', '.js').trim(), 's = "a\\" // b"');
    // A marker from another language is code: `#` in C#, `--` in JS.
    assert.equal(D.codePart('x--; y = a # b', '.js'), 'x--; y = a # b');
    assert.ok(D.isComment('SELECT 1; -- note', '.sql'));
    assert.ok(D.isComment('run(); //note', '.ts'));
    assert.ok(!D.isComment('run(" // ");', '.cs'));
    assert.equal(D.codePart('"a // b" + LegacyThing', '.js'), '"a // b" + LegacyThing');
    // A marker counts only at the start of a word: `$#`, `${#a}` and `a#b` are code.
    for (const line of ['if [ $# -gt 0 ]; then LegacyShellPolicy; fi', 'echo ${#arr[@]} x#y']) assert.equal(D.codePart(line, '.sh'), line);
    assert.equal(D.codePart('key: a#b # note', '.yml').trim(), 'key: a#b');
    assert.equal(D.codePart('SELECT 1; /* LegacySqlPolicy */', '.sql').trim(), 'SELECT 1;');
});

test('gather: a removed SQL call replaced by a trailing -- comment is vanished', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'db/q.sql': 'SELECT LegacySqlPolicy();\n',
        'docs/design.md': 'Queries call LegacySqlPolicy.\n',
    });
    write(r, 'db/q.sql', 'SELECT 1; -- LegacySqlPolicy is gone\n');
    const b = gather(r);
    assert.ok('LegacySqlPolicy' in b.vanished, JSON.stringify(b.vanished));
}));

test('gather: a comment marker inside a string does not hide a removed symbol', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/A.cs': 'class A { void Run() { run(" // "); LegacyRetryPolicy.Go(); } }\n',
        'docs/design.md': 'See LegacyRetryPolicy.\n',
    });
    write(r, 'src/A.cs', 'class A { void Run() { run(" // "); } }\n');
    assert.ok('LegacyRetryPolicy' in gather(r).vanished);
}));

test('unquotePath: raw non-BMP characters next to escapes', () => {
    assert.equal(D.unquotePath('"src/📦\\tChargeService.cs"'), 'src/📦\tChargeService.cs');
});

test('gather: a C-quoted path with an emoji keeps its hunks', () => withTmp((tmp) => {
    const name = 'src/📦\tChargeService.cs';
    const r = repoWith(tmp, { [name]: '// about the value\nx = 1;\n' });
    write(r, name, '// about the value\nx = 2;\n');
    const b = gather(r);
    assert.deepEqual(b.changedFiles, [name]);
    assert.deepEqual(b.comments[name], [[1, '// about the value']]);
}));

test('gather: removed lines of a code-to-doc rename are read as code', () => withTmp((tmp) => {
    const body = 'class Legacy {\n    int a = 1;\n    int b = 2;\n    int c = 3;\n    int d = 4;\n    int e = 5;\n}\n';
    const r = repoWith(tmp, {
        'src/Legacy.cs': body.replace('    int e = 5;\n', '    int e = 5;\n    void Run() { LegacyRetryPolicy.Go(); }\n'),
        'docs/design.md': 'See LegacyRetryPolicy.\n',
    });
    sh(r, 'mv', 'src/Legacy.cs', 'docs/archive.md');
    write(r, 'docs/archive.md', body);
    const b = gather(r);
    assert.equal(b.renamedOrDeleted[0][0][0], 'R');
    assert.ok('LegacyRetryPolicy' in b.vanished, JSON.stringify(b.vanished));
}));

test('gather: grep.column in git config does not leak into hit text', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/ChargeService.cs': 'x = 1;\n',
        'docs/design.md': 'The ChargeService retries.\n',
    });
    sh(r, 'config', 'grep.column', 'true');
    write(r, 'src/ChargeService.cs', 'x = 2;\n');
    assert.deepEqual(gather(r).docs['docs/design.md'], [[1, 'ChargeService', 'The ChargeService retries.']]);
}));

test('gather: an untracked symlink is listed but not read', () => withTmp((tmp) => {
    fs.writeFileSync(path.join(tmp, 'secret.cs'), '// SECRET\n');
    const r = repoWith(tmp, { 'src/A.cs': 'x = 1;\n' });
    fs.symlinkSync(path.join(tmp, 'secret.cs'), path.join(r, 'src/Link.cs'));
    const b = gather(r);
    assert.deepEqual(b.untracked, ['src/Link.cs']);
    const out = D.render(b);
    assert.ok(out.includes('**Working-tree changes**'), out);
    assert.ok(!(JSON.stringify(b) + out).includes('SECRET'));
}));

// ------------------------------------------------------- the working tree

test('gather: an untracked symlink does not overwrite a staged deletion', () => withTmp((tmp) => {
    fs.writeFileSync(path.join(tmp, 'outside.cs'), 'class Elsewhere {}\n');
    const r = repoWith(tmp, {
        'src/lost.cs': 'class LostThing {}\n',
        'docs/design.md': 'See LostThing.\n',
    });
    sh(r, 'rm', '-q', 'src/lost.cs');
    fs.mkdirSync(path.join(r, 'src'), { recursive: true });
    fs.symlinkSync(path.join(tmp, 'outside.cs'), path.join(r, 'src/lost.cs'));
    const b = gather(r);
    assert.deepEqual(b.deleted, ['src/lost.cs']);
    assert.deepEqual(b.untracked, ['src/lost.cs']);
    assert.deepEqual(b.vanished.LostThing.map(([p]) => p), ['docs/design.md']);
}));

// ------------------------------------------------------------- large files

test('gather: a large untracked file over a staged deletion does not overflow the stack', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'src/big.cs': 'class BigThing {}\n' });
    sh(r, 'rm', '-q', 'src/big.cs');
    fs.mkdirSync(path.join(r, 'src'), { recursive: true });
    fs.writeFileSync(path.join(r, 'src/big.cs'), 'x = 1;\n'.repeat(160000));
    const b = gather(r);
    assert.deepEqual(b.deleted, ['src/big.cs']);
}));

test('codePart: a long minified line with many divisions scans in linear time', () => {
    // Growth, not an absolute time: 8x the input takes ~8x as long when linear, ~64x when
    // quadratic; the wide gap keeps a loaded machine from failing it.
    const best = (n) => {
        const line = 'a=b/c;'.repeat(n);
        let min = Infinity;
        for (let k = 0; k < 3; k++) {
            const t0 = process.hrtime.bigint();
            assert.equal(D.codePart(line, '.js'), line);
            min = Math.min(min, Number(process.hrtime.bigint() - t0));
        }
        return min;
    };
    best(5000); // warm up
    const ratio = best(40000) / best(5000);
    assert.ok(ratio < 24, `8x input took ${ratio.toFixed(1)}x as long`);
});

// ------------------------------------------- one exclusion for every source

test('gather: a skipped knowledge base is no source of candidates, in its comments, its code or its changes', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        '.lorekeeper/config.json': JSON.stringify({ knowledgeBasePath: 'handbook' }),
        'handbook/knowledge/example.js': '// Retries through RetryHelper.\nLegacyRetryPolicy.go();\n',
        'src/Charge.cs': 'class Charge { void Run() { LegacyRetryPolicy.Go(3); } }\n',
        'docs/design.md': 'Uses LegacyRetryPolicy.\n',
    }, 'solo');
    write(r, 'handbook/knowledge/example.js', '// Retries through RetryHelper twice.\nLegacyRetryPolicy.go();\nclass KbOnlyThing {}\n');
    write(r, 'src/Charge.cs', 'class Charge { void Run() { RetryPolicy.Go(5); } }\n');
    const b = gather(r);
    assert.ok(b.changedFiles.includes('handbook/knowledge/example.js'), 'the inventory stays complete');
    assert.ok(!('handbook/knowledge/example.js' in b.comments), 'no comment candidate from the skipped KB');
    assert.deepEqual(b.vanished.LegacyRetryPolicy.map(([p]) => p), ['docs/design.md'], 'a call in the skipped KB keeps nothing alive');
    assert.ok(!Object.values(b.docs).flat().some(([, sym]) => sym === 'KbOnlyThing'), 'its declarations are not searched for');
}));

test('gather: a declaration written in an ADR is no changed symbol', () => withTmp((tmp) => {
    const r = repoWith(tmp, { 'docs/adr/0001-x.md': '# x\n', 'docs/design.md': 'LegacyPolicy decides.\n' });
    write(r, 'docs/adr/0001-x.md', '# x\n\n```\nclass LegacyPolicy {}\n```\n');
    assert.deepEqual(Object.keys(gather(r).docs), []);
}));

test('resolveExclusions: a checkout whose remote names a fork resolves as adr-lint resolves it', () => withTmp((tmp) => {
    const hh = household(tmp);
    const svc = path.join(hh, 'svc');
    sh(svc, 'remote', 'add', 'origin', 'https://github.com/someone/svc-fork.git');
    assert.deepEqual(ex(svc), { adr: ['docs/decisions-log'], kb: [] });
}));

test('gather: in the knowledge base itself, its knowledge nodes are living docs', () => withTmp((tmp) => {
    const hh = household(tmp);
    const kb = path.join(hh, 'kb');
    write(kb, 'src/tool.js', 'function legacyTool() {}\nlegacyTool();\n');
    write(kb, 'knowledge/domain/planning.md', 'Plans run legacyTool.\n');
    write(kb, 'knowledge/adrs/0001-tool.md', 'We chose legacyTool.\n');
    sh(kb, 'add', '.');
    sh(kb, 'commit', '-qm', 'init');
    sh(kb, 'checkout', '-qb', 'feature');
    write(kb, 'src/tool.js', 'function newTool() {}\nnewTool();\n');
    assert.deepEqual(gather(kb).vanished.legacyTool.map(([p]) => p), ['knowledge/domain/planning.md']);
}));

test('gather: a removed path is named by whole paths only, in docs and in code comments', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/legacy.js': 'export const a = 1;\n',
        'src/legacy.jsx': 'export const b = 1;\n',
        'src/main.js': '// Reads src/legacy.js at start.\nconst legacyPath = "src/legacy.js";\n',
        'docs/design.md': 'The view lives in src/legacy.jsx.\n',
    });
    sh(r, 'rm', '-q', 'src/legacy.js');
    const hits = gather(r).vanished['path:src/legacy.js'];
    assert.deepEqual(hits.map(([p, n]) => `${p}:${n}`), ['src/main.js:1']);
}));

test('gather: a relative Markdown link names the removed path it resolves to', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'config/settings.json': '{}\n',
        'README.md': 'See [config](./config/settings.json).\n',
        'docs/guide.md': 'See [config](../config/settings.json) and [old](../config/settings.json.bak).\n',
        'docs/other.md': 'See [config](./config/settings.json), which is docs/config.\n',
    });
    sh(r, 'rm', '-q', 'config/settings.json');
    const hits = gather(r).vanished['path:config/settings.json'] || [];
    assert.deepEqual(hits.map(([p, n]) => `${p}:${n}`).sort(), ['README.md:1', 'docs/guide.md:1']);
}));

test('gather: a rename across the exclusion boundary judges each side by its own path', () => withTmp((tmp) => {
    const body = Array.from({ length: 20 }, (_, i) => `export const keep${i} = ${i};\n`).join('');
    const r = repoWith(tmp, {
        '.lorekeeper/config.json': JSON.stringify({ knowledgeBasePath: 'handbook' }),
        'src/example.js': `class LegacyPolicy {}\n${body}`,
        'handbook/knowledge/kb.js': `class KbThing {}\n${body}`,
        'README.md': 'Uses LegacyPolicy and KbThing.\n',
    }, 'solo');
    sh(r, 'mv', 'src/example.js', 'handbook/knowledge/example.js');
    write(r, 'handbook/knowledge/example.js', body);
    sh(r, 'mv', 'handbook/knowledge/kb.js', 'src/kb.js');
    write(r, 'src/kb.js', body);
    sh(r, 'add', '-A');
    sh(r, 'commit', '-qm', 'move');
    const b = gather(r);
    assert.deepEqual((b.vanished.LegacyPolicy || []).map(([p]) => p), ['README.md'], 'code removed on its way into the KB still counts');
    assert.equal(b.vanished.KbThing, undefined, 'lines removed from the KB seed nothing');
}));

test('gather: in a standalone knowledge base, its knowledge nodes are living docs', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        '.lorekeeper/config.json': JSON.stringify({ knowledgeBasePath: '.' }),
        'src/a.js': 'function LegacyPolicy() {}\nLegacyPolicy();\n',
        'knowledge/domain/notes.md': 'Plans run LegacyPolicy.\n',
    }, 'solo');
    write(r, 'src/a.js', 'function NewPolicy() {}\nNewPolicy();\n');
    assert.deepEqual((gather(r).vanished.LegacyPolicy || []).map(([p]) => p), ['knowledge/domain/notes.md']);
}));

test('gather: a removed path in a code line counts only in its comment', () => withTmp((tmp) => {
    const r = repoWith(tmp, {
        'src/legacy.js': 'export const a = 1;\n',
        'src/main.js': 'const filename = "src/legacy.js"; // reload on save\n',
    });
    sh(r, 'rm', '-q', 'src/legacy.js');
    assert.equal(gather(r).vanished['path:src/legacy.js'], undefined);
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
