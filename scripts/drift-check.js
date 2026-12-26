#!/usr/bin/env node
'use strict';

// drift-check: gathers the prose on the current branch of one repo that is most likely to have
// stopped being true because of the branch's changes, so a reader can check each claim against
// the code. Four kinds of candidate:
//
//   1. comments  - comment lines inside or next to changed hunks
//   2. vanished  - identifiers or paths the branch removed from code that prose (comments or
//                  living docs) still mentions
//   3. docs      - living design docs that mention a changed file or symbol
//   4. pr        - the open PR's title and body
//
// It only surfaces candidates; deciding what is stale is the reader's job. Which documents are
// snapshots (and so expected to differ from the code) comes from the household manifest or
// `.lorekeeper/config.json`, via the same resolver adr-lint uses: the ADR homes and the
// knowledge base are not named here.
//
// No dependencies; Node 22+, git on PATH, `gh` optional (only for the PR body).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const H = require('./adr/homes');
const G = require('./adr/git');
const { toPosix } = require('./adr/glob');

const USAGE = 'usage: drift-check.js [--repo <path>] [--base <ref>] [--pr <n>] [--context <n>] [--json] [--no-pr] [--help]';

const CODE_EXTS = new Set([
    '.cs', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.java',
    '.kt', '.rs', '.sh', '.ps1', '.sql', '.css', '.scss', '.razor', '.cshtml',
    '.yml', '.yaml', '.tf', '.vue', '.svelte',
]);
const DOC_EXTS = new Set(['.md', '.mdx']);

// Line-comment markers by extension; block-comment continuation lines ("* x") and openers
// ("/*", "<!--", '"""') are recognised for every code file.
const HASH_EXTS = new Set(['.py', '.sh', '.ps1', '.yml', '.yaml', '.tf']);
const DASH_EXTS = new Set(['.sql']);
const BLOCK_STARTS = ['/*', '*', '<!--', '@*', '"""', "'''"];

const DECL_RE = /\b(?:class|interface|record|struct|enum|function|def|func|type|const|let|var|namespace|module)\s+([\p{L}_][\p{L}\p{N}_]{2,})/gu;
// C#/Java/TS method-ish signatures: `public async Task<Foo> DoThing(`
const METHOD_RE = /\b(?:public|private|protected|internal|static|async|override|virtual)\b[\w<>[\],.?\s]*?\s([\p{L}_][\p{L}\p{N}_]{2,})\s*(?:<[^<>()]*>)?\s*\(/gu;
const IDENT_RE = /(?<![\p{L}\p{N}_])[\p{L}_][\p{L}\p{N}_]{3,}(?![\p{L}\p{N}_])/gu;

// Too common to be meaningful when they disappear from a diff.
const STOPWORDS = new Set([
    'this', 'that', 'with', 'from', 'return', 'true', 'false', 'null', 'none',
    'void', 'self', 'string', 'async', 'await', 'const', 'class', 'public',
    'private', 'static', 'import', 'export', 'default', 'function', 'value',
    'type', 'else', 'case', 'break', 'throw', 'new', 'var', 'let', 'task',
    'list', 'data', 'result', 'error', 'name', 'item', 'items', 'index',
    'then', 'when', 'where', 'select', 'into', 'readonly', 'override',
    'protected', 'internal', 'interface', 'record', 'number',
    'boolean', 'undefined', 'object', 'props', 'state', 'args', 'kwargs',
]);

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const DATED_RE = /^\d{4}-\d{2}-\d{2}/;

const GENERIC_STEMS = new Set([
    'readme', 'index', 'utils', 'util', 'helpers', 'helper', 'common', 'types', 'constants',
    'main', 'app', 'program', 'startup', 'config', 'settings', '__init__', 'mod', 'lib',
    'claude', 'agents', 'changelog', 'license',
]);

// ---------------------------------------------------------------- git helpers

function git(repo, args, ok = [0]) {
    const r = spawnSync('git', ['-c', 'core.quotepath=off', '-C', repo, ...args], {
        encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
    });
    if (r.error) throw new Error(`git ${args[0]}: ${r.error.message}`); // e.g. E2BIG
    if (!ok.includes(r.status)) throw new Error(`git ${args[0]}: ${String(r.stderr).trim()}`);
    return r.stdout;
}

function gitLines(repo, args, ok) {
    return git(repo, args, ok).split('\n').filter((l) => l !== '');
}

// Merge-base of HEAD with the base branch; prefers origin/<base>.
function resolveBase(repo, base) {
    let candidates;
    if (base) {
        candidates = [`origin/${base}`, base];
    } else {
        const r = spawnSync('git', ['-C', repo, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { encoding: 'utf8' });
        candidates = [r.status === 0 ? r.stdout.trim() : '', 'origin/main', 'origin/master', 'main', 'master'];
    }
    for (const c of candidates) {
        if (c && G.revExists(repo, c)) return { ref: c, mergeBase: git(repo, ['merge-base', 'HEAD', c]).trim() };
    }
    throw new Error('could not find a base branch; pass --base');
}

// ------------------------------------------------------------- pure parsing

const extOf = (p) => path.posix.extname(p).toLowerCase();

function isComment(line, ext) {
    const s = line.trim();
    if (!s) return false;
    if (s.startsWith('//') || BLOCK_STARTS.some((b) => s.startsWith(b))) return true;
    if (HASH_EXTS.has(ext) && s.startsWith('#') && !s.startsWith('#!')) return true;
    if (DASH_EXTS.has(ext) && s.startsWith('--')) return true;
    // trailing comment: `code;  // note`
    return s.includes(' // ') || (HASH_EXTS.has(ext) && s.includes(' # '));
}

// Splits a unified diff into { path: { hunks: [[newStart, newLen]], added, removed } }. Paths
// are the new side; a deleted file is keyed on its old path and flagged `deleted`, so the
// symbols it took with it still count as removed.
//
// Hunk bodies are read by counting down the old/new lengths from each `@@` header, so a
// removed SQL comment (`-- x` shows up as `--- x`) or an added `++ x` line is never mistaken
// for a file header.
function parseDiff(text) {
    const files = Object.create(null);
    let cur = null;
    let oldPath = null;
    let oldLeft = 0;
    let newLeft = 0;
    for (const line of text.split('\n')) {
        if (line.startsWith('diff --git ')) { // never a hunk body line
            oldLeft = newLeft = 0;
            cur = oldPath = null;
            continue;
        }
        if (oldLeft > 0 || newLeft > 0) {
            if (cur !== null) {
                if (line.startsWith('+')) cur.added.push(line.slice(1));
                else if (line.startsWith('-')) cur.removed.push(line.slice(1));
            }
            if (line.startsWith('-')) oldLeft--;
            else if (line.startsWith('+')) newLeft--;
            else if (line.startsWith(' ')) { oldLeft--; newLeft--; }
            // "\ No newline at end of file" consumes neither side
            continue;
        }
        let m;
        if (line.startsWith('--- ')) {
            const p = line.slice(4).replace(/\t.*$/, '');
            oldPath = p === '/dev/null' ? null : (p.startsWith('a/') ? p.slice(2) : p);
        } else if (line.startsWith('+++ ')) {
            let p = line.slice(4).replace(/\t.*$/, '');
            if (p.startsWith('b/')) p = p.slice(2);
            if (p === '/dev/null') {
                if (oldPath === null) cur = null;
                else {
                    files[oldPath] = files[oldPath] || { hunks: [], added: [], removed: [], deleted: true };
                    cur = files[oldPath];
                }
            } else {
                files[p] = files[p] || { hunks: [], added: [], removed: [] };
                cur = files[p];
            }
        } else if ((m = HUNK_RE.exec(line))) {
            oldLeft = m[2] === undefined ? 1 : Number(m[2]);
            newLeft = m[4] === undefined ? 1 : Number(m[4]);
            if (cur !== null && !cur.deleted) cur.hunks.push([Number(m[3]), newLeft]);
        }
    }
    return files;
}

// camelCase, snake_case or ACRONYM, not a plain English word like `first`, which would match
// every doc in the repo. A single capitalised word (`Charge`) counts only when it came from a
// declaration; scraped from arbitrary removed lines it is usually prose (`Include`, `Safe`).
function looksLikeSymbol(t, allowSingleWord = true) {
    if (STOPWORDS.has(t.toLowerCase())) return false;
    if (/\p{Ll}\p{Lu}|_|\p{Lu}{2}/u.test(t)) return true;
    return allowSingleWord && /^\p{Lu}/u.test(t);
}

function declaredNames(lines) {
    const names = new Set();
    for (const l of lines) {
        for (const m of l.matchAll(DECL_RE)) names.add(m[1]);
        for (const m of l.matchAll(METHOD_RE)) names.add(m[1]);
    }
    return new Set([...names].filter((n) => looksLikeSymbol(n)));
}

// Identifiers present in removed lines but absent from added lines.
function vanishedCandidates(removed, added) {
    const gone = new Set(removed.join('\n').match(IDENT_RE) || []);
    const still = new Set(added.join('\n').match(IDENT_RE) || []);
    return new Set([...gone].filter((t) => !still.has(t) && looksLikeSymbol(t, false)));
}

// File names shared by many files in a repo; a doc mentioning one says nothing about which
// file it means.
function isGenericName(name) {
    return GENERIC_STEMS.has(path.posix.parse(name).name.toLowerCase());
}

// ------------------------------------------------------------ exclusions

function realLoose(p) {
    const abs = path.resolve(p);
    if (fs.existsSync(abs)) return fs.realpathSync(abs);
    const parent = path.dirname(abs);
    return parent === abs ? abs : path.join(realLoose(parent), path.basename(abs));
}

// `abs` as a posix path relative to `root` when it lies strictly inside it, else null.
function inside(root, abs) {
    if (!abs) return null;
    const rel = path.relative(realLoose(root), realLoose(abs));
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return toPosix(rel);
}

// The main worktree of the repository `root` belongs to, or null when `root` is not a linked
// worktree.
function mainWorktree(root) {
    const r = spawnSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
    if (r.status !== 0) return null;
    const common = r.stdout.trim();
    const main = path.basename(common) === '.git' ? path.dirname(common) : null;
    return main && realLoose(main) !== realLoose(root) ? main : null;
}

// Whether the JSON file at `file` declares what `pick` reads from it.
function declares(file, pick) {
    try {
        return !!pick(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (e) {
        return false;
    }
}

// The directories of `root` that hold records of a moment in time, as repo-relative posix
// prefixes, taken from the manifest the way adr-lint takes them:
//   adr   - ADR homes (this repo's local home, the team KB's shared home, other KBs' homes);
//   kb    - a knowledge base checked out inside this repo, which has its own update flow.
// A knowledge base that IS the repo is not excluded: its docs are checked, minus its ADR home.
// `adrSource` and `kbSource` say whether the repo's own ADR home and the knowledge base were
// declared ('manifest') or are the defaults.
// A linked worktree outside the household reads the manifest through its main worktree.
function resolveExclusions(root, env = process.env) {
    let homes = H.resolveHomes(root, env);
    if (homes.mode === 'single') {
        const main = mainWorktree(root);
        if (main && H.findHousehold(main)) {
            homes = H.resolveHomes(main, env);
        }
    }
    const name = H.repoFromRemote(homes, G.originUrl(root)) || G.repoName(root);
    const adr = [];
    const kb = [];
    let adrSource = 'default';
    let kbSource = 'default';
    if (homes.mode === 'household') {
        const entry = homes.repos.find((r) => r && r.name === name);
        adr.push(path.join(root, (entry && entry.adrDir) || homes.config.localDir));
        if ((entry && entry.adrDir) || declares(path.join(homes.root, 'household.json'), (m) => m.adr && m.adr.localDir)) adrSource = 'manifest';
        if (declares(path.join(homes.root, 'household.json'), (m) => m.knowledge_base)) kbSource = 'manifest';
        const kbNames = [homes.teamKb, ...homes.otherKbs.map((k) => k.name)];
        for (const k of kbNames) kb.push(path.join(homes.root, k));
        adr.push(homes.sharedHome, ...homes.otherKbs.map((k) => k.dir));
        // This checkout may be a worktree of the KB itself: its shared home is its own.
        if (kbNames.includes(name)) adr.push(path.join(root, 'knowledge', homes.config.sharedDir));
    } else {
        adr.push(homes.localHomes[0].dir);
        const cfg = path.join(homes.root, '.lorekeeper', 'config.json');
        if (declares(cfg, (c) => c.adr && c.adr.localDir)) adrSource = 'manifest';
        if (declares(cfg, (c) => c.knowledgeBasePath)) kbSource = 'manifest';
        if (homes.sharedHome) adr.push(homes.sharedHome);
        if (homes.sharedRoot) kb.push(homes.sharedRoot);
    }
    const prefixes = (dirs) => [...new Set(dirs.map((d) => inside(root, d)).filter((p) => p !== null))].sort();
    return { adr: prefixes(adr), kb: prefixes(kb), adrSource, kbSource };
}

function underAny(p, prefixes) {
    return prefixes.some((x) => p === x || p.startsWith(`${x}/`));
}

// Docs that claim to describe the system *now*. Dated plans/specs and changelogs are snapshots
// of intent at a point in time and are expected to drift, so they are excluded; so are the ADR
// homes and any knowledge base inside the repo (`exclusions`, from the manifest).
function isLivingDoc(p, exclusions = { adr: [], kb: [] }) {
    const ext = extOf(p);
    if (!DOC_EXTS.has(ext)) return false;
    if (underAny(p, exclusions.adr) || underAny(p, exclusions.kb)) return false;
    const parts = p.split('/').map((x) => x.toLowerCase());
    const base = parts[parts.length - 1];
    if (parts.slice(0, -1).some((x) => x === 'plans' || x === 'changelog')) return false;
    if (DATED_RE.test(path.posix.basename(p)) || base.startsWith('changelog')) return false;
    return ['docs', 'doc', 'specs', 'design'].includes(parts[0])
        || base.includes('design') || base.includes('architecture')
        || ['readme.md', 'claude.md', 'agents.md'].includes(base);
}

// ----------------------------------------------------------------- gathering

function commentsNearHunks(repo, p, hunks, context) {
    const ext = extOf(p);
    if (!CODE_EXTS.has(ext)) return [];
    const file = path.join(repo, p);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return [];
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const wanted = new Set();
    for (const [start, length] of hunks) {
        const lo = Math.max(1, start - context);
        const hi = Math.min(lines.length, start + Math.max(length, 1) - 1 + context);
        for (let n = lo; n <= hi; n++) wanted.add(n);
    }
    return [...wanted].sort((a, b) => a - b)
        .filter((n) => isComment(lines[n - 1], ext))
        .map((n) => [n, lines[n - 1].trim()]);
}

// Split argv items into chunks that stay well under the OS limit on command-line length.
function* batches(items, maxBytes = 24000) {
    let chunk = [];
    let size = 0;
    for (const it of items) {
        const n = Buffer.byteLength(it) + 1;
        if (chunk.length && size + n > maxBytes) {
            yield chunk;
            chunk = [];
            size = 0;
        }
        chunk.push(it);
        size += n;
    }
    if (chunk.length) yield chunk;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// git grep -w for many words; returns Map(word -> [[path, line, text]]). The paths are passed
// in batches so a large repo can't overflow argv; git grep exits 1 for "no match", anything
// above that is an error.
function grepWords(repo, words, pathspecs) {
    const out = new Map();
    if (!words.size || !pathspecs.length) return out;
    const args = ['grep', '-n', '-w', '-I', '-F', '--no-color', '--untracked'];
    for (const w of [...words].sort()) args.push('-e', w);
    const rows = [];
    for (const chunk of batches(pathspecs)) rows.push(...gitLines(repo, [...args, '--', ...chunk], [0, 1]));
    const res = new Map([...words].map((w) => [w, new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(w)}(?![\\p{L}\\p{N}_])`, 'u')]));
    for (const row of rows) {
        const m = /^([^:]*):(\d+):(.*?)\r?$/.exec(row);
        if (!m) continue;
        for (const [w, re] of res) {
            if (re.test(m[3])) {
                if (!out.has(w)) out.set(w, []);
                out.get(w).push([m[1], Number(m[2]), m[3].trim()]);
            }
        }
    }
    return out;
}

function prInfo(repo, pr) {
    const args = ['pr', 'view', ...(pr ? [String(pr)] : []), '--json', 'number,title,body,url,baseRefName,headRefName'];
    const r = spawnSync('gh', args, { cwd: repo, encoding: 'utf8', timeout: 60000 });
    if (r.error) return { error: r.error.message };
    if (r.status !== 0) return { error: String(r.stderr).trim() || 'no PR for this branch' };
    return JSON.parse(r.stdout);
}

// opts: { base, pr, context, maxVanished, prInfo } (prInfo replaces the `gh pr view` lookup).
function gather(repoArg, opts = {}) {
    const repo = fs.realpathSync(repoArg);
    const root = G.gitRoot(repo);
    if (!root) throw new Error(`${repoArg} is not inside a git repository`);
    const context = opts.context === undefined ? 15 : opts.context;
    const maxVanished = opts.maxVanished === undefined ? 150 : opts.maxVanished;
    const prData = (opts.prInfo || prInfo)(root, opts.pr);
    let base = opts.base;
    if (!base && prData.baseRefName) base = prData.baseRefName;
    const { ref: baseRef, mergeBase: mb } = resolveBase(root, base);

    // merge-base vs working tree: includes uncommitted edits to tracked files. Prefixes are
    // pinned so diff.mnemonicPrefix / diff.noprefix in the user's git config can't change how
    // paths are read.
    const diff = parseDiff(git(root, ['diff', '-U0', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', mb]));
    const renames = gitLines(root, ['diff', '--name-status', '-M', mb])
        .map((l) => l.split('\t')).filter((r) => r[0][0] === 'R' || r[0][0] === 'D');
    const oldPaths = renames.map((r) => r[1]);

    // New files git doesn't track yet are invisible to `git diff`. Count their lines as added
    // so a symbol moved into one isn't reported as vanished, and so their declarations feed
    // the doc search. Their own comments were written with the code, so they aren't listed as
    // drift candidates.
    const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard']);
    for (const p of untracked) {
        const ext = extOf(p);
        if (!CODE_EXTS.has(ext) && !DOC_EXTS.has(ext)) continue;
        let text;
        try {
            text = fs.readFileSync(path.join(root, p), 'utf8');
        } catch (e) {
            continue;
        }
        diff[p] = { hunks: [], added: text.split(/\r?\n/), removed: [], isNew: true };
    }

    const uncommitted = gitLines(root, ['status', '--porcelain']).filter((l) => l.slice(0, 2) !== '??').map((l) => l.slice(3)).sort();

    const exclusions = resolveExclusions(root);
    const tracked = [...gitLines(root, ['ls-files']), ...untracked];
    const living = tracked.filter((p) => isLivingDoc(p, exclusions));
    const codeFiles = tracked.filter((p) => CODE_EXTS.has(extOf(p)));

    const comments = Object.create(null);
    for (const [p, d] of Object.entries(diff)) {
        if (d.deleted) continue;
        const hits = commentsNearHunks(root, p, d.hunks, context);
        if (hits.length) comments[p] = hits;
    }

    const removedAll = Object.values(diff).flatMap((d) => d.removed);
    const addedAll = Object.values(diff).flatMap((d) => d.added);
    const allCands = [...vanishedCandidates(removedAll, addedAll)].sort();
    const cands = allCands.slice(0, maxVanished);

    // A candidate truly vanished only if no code line still uses it outside a comment. Then
    // any prose mention of it is suspect.
    const uses = codeFiles.length ? grepWords(root, new Set(cands), codeFiles) : new Map();
    const docUses = living.length ? grepWords(root, new Set(cands), living) : new Map();
    const vanished = Object.create(null);
    for (const w of cands) {
        const hits = uses.get(w) || [];
        if (hits.some(([p, , t]) => !isComment(t, extOf(p)))) continue; // still used in code
        const prose = [...hits, ...(docUses.get(w) || [])];
        if (prose.length) vanished[w] = prose;
    }

    for (const old of oldPaths) {
        const name = path.posix.basename(old);
        // Match the bare file name only as a whole word, and not at all when it is so generic
        // (README.md, index.ts) that it names many files.
        const nameRe = isGenericName(name) ? null : new RegExp(`(?<![\\w./-])${escapeRe(name)}(?![\\w-])`);
        const hits = [];
        for (const p of living) {
            let txt;
            try {
                txt = fs.readFileSync(path.join(root, p), 'utf8');
            } catch (e) {
                continue;
            }
            txt.split(/\r?\n/).forEach((line, i) => {
                if (line.includes(old) || (nameRe && nameRe.test(line))) hits.push([p, i + 1, line.trim()]);
            });
        }
        if (hits.length) vanished[`path:${old}`] = hits;
    }

    const symbols = declaredNames([...removedAll, ...addedAll]);
    for (const p of Object.keys(diff)) {
        const stem = path.posix.parse(p).name;
        if (CODE_EXTS.has(extOf(p)) && stem.length > 3) symbols.add(stem);
    }
    const docHits = living.length ? grepWords(root, symbols, living) : new Map();
    const docs = Object.create(null);
    for (const [sym, rows] of docHits) {
        for (const [p, ln, text] of rows) (docs[p] = docs[p] || []).push([ln, sym, text]);
    }

    return {
        repo: root,
        base: baseRef,
        mergeBase: mb.slice(0, 12),
        changedFiles: Object.keys(diff).filter((p) => !diff[p].deleted).sort(),
        deleted: Object.keys(diff).filter((p) => diff[p].deleted).sort(),
        renamedOrDeleted: renames,
        uncommitted,
        untracked: Object.keys(diff).filter((p) => diff[p].isNew).sort(),
        exclusions,
        comments,
        vanished,
        docs,
        vanishedChecked: cands.length,
        vanishedTotal: allCands.length,
        pr: prData,
    };
}

// ------------------------------------------------------------------ rendering

// Collapse runs of consecutive comment lines into one `L12-18: ...` entry. The reader has to
// open the file to judge a comment anyway; the bundle only needs to say where to look and
// what it's about.
function commentBlocks(hits, width = 110) {
    const blocks = [];
    let start = null;
    let prev = null;
    let text = [];
    const clean = (x) => x.replace(/^(\/\/+|\/?\*+\/?|#+|--|<!--|@\*)\s?/, '').replace(/\s*(\*+\/|-->|\*@)$/, '').trim();
    for (const [n, t] of [...hits, [null, null]]) {
        if (n !== null && prev !== null && n === prev + 1) {
            text.push(t);
            prev = n;
            continue;
        }
        if (start !== null) {
            const joined = text.map(clean).join(' ').trim();
            if (joined) {
                const span = start === prev ? `L${start}` : `L${start}-${prev}`;
                blocks.push(`${span}: ${joined.length <= width ? joined : `${joined.slice(0, width)}…`}`);
            }
        }
        start = prev = n;
        text = t === null ? [] : [t];
    }
    return blocks;
}

function render(b, cap = 40) {
    // changedFiles includes untracked files; count them apart so the header doesn't overstate
    // what the branch itself changed.
    const nNew = b.untracked.length;
    const nChanged = b.changedFiles.length - nNew;
    let files = `${nChanged} changed file${nChanged === 1 ? '' : 's'}`;
    if (nNew) files += `, ${nNew} untracked`;
    const o = [`# Drift candidates — ${b.repo}`, `base \`${b.base}\` (merge-base ${b.mergeBase}), ${files}`];
    const skipped = [...b.exclusions.adr, ...b.exclusions.kb];
    const source = `ADR home: ${b.exclusions.adrSource === 'manifest' ? 'from the manifest' : 'default, none declared'}; knowledge base: ${b.exclusions.kbSource === 'manifest' ? 'from the manifest' : 'default, none declared'}`;
    o.push(skipped.length
        ? `Skipped as snapshots or a separate update flow (${source}): ${skipped.map((x) => `\`${x}/\``).join(', ')}`
        : `Skipped as snapshots: none (${source})`, '');
    if (b.uncommitted.length || b.untracked.length) {
        o.push('**Not pushed** — check the PR body against pushed commits, and mark findings that depend on these:',
            `- uncommitted: ${b.uncommitted.join(', ') || '—'}`,
            `- untracked (new): ${b.untracked.join(', ') || '—'}`, '');
    }

    o.push('## 1. Comments in or next to changed code');
    if (!Object.keys(b.comments).length) o.push('_none_');
    for (const [p, hits] of Object.entries(b.comments)) {
        o.push(`### ${p}`, ...commentBlocks(hits).map((r) => `- ${r}`));
    }
    o.push('');

    o.push('## 2. Prose still naming things this branch removed',
        '_Symbol/path is gone from code but still mentioned here._');
    if (b.vanishedChecked < b.vanishedTotal) {
        o.push(`_truncated: checked ${b.vanishedChecked} of ${b.vanishedTotal} removed names (alphabetical); names past the cut were not checked._`);
    }
    if (!Object.keys(b.vanished).length) o.push('_none_');
    for (const [sym, hits] of Object.entries(b.vanished)) {
        o.push(`### \`${sym}\``, ...hits.slice(0, cap).map(([p, n, t]) => `- ${p}:${n}: ${t}`));
    }
    o.push('');

    o.push('## 3. Living docs mentioning changed files/symbols');
    if (!Object.keys(b.docs).length) o.push('_none_');
    for (const p of Object.keys(b.docs).sort()) {
        const rows = [...b.docs[p]].sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : 1));
        o.push(`### ${p}`, ...rows.slice(0, cap).map(([n, s, t]) => `- L${n} [\`${s}\`]: ${t}`));
    }
    o.push('');

    o.push('## 4. PR description');
    const pr = b.pr;
    if (pr.error) o.push(`_no PR: ${pr.error}_`);
    else o.push(`#${pr.number} ${pr.title} — ${pr.url}`, '', '```markdown', pr.body || '(empty)', '```');
    return o.join('\n');
}

// ----------------------------------------------------------------------- CLI

function parseArgs(argv) {
    const flags = {};
    const valued = ['repo', 'base', 'pr', 'context'];
    for (let i = 0; i < argv.length; i++) {
        const m = /^--([^=]+)(?:=(.*))?$/.exec(argv[i]);
        if (!m) throw new Error(`unknown argument ${argv[i]}`);
        const [, name, inline] = m;
        if (name === 'help' || name === 'json' || name === 'no-pr') {
            if (inline !== undefined) throw new Error(`--${name} takes no value`);
            flags[name] = true;
        } else if (valued.includes(name)) {
            if (inline !== undefined) flags[name] = inline;
            else if (i + 1 < argv.length) flags[name] = argv[++i];
            else throw new Error(`--${name} needs a value`);
            if ((name === 'pr' || name === 'context') && !/^\d+$/.test(flags[name])) {
                throw new Error(`--${name} needs a whole number, got "${flags[name]}"`);
            }
        } else throw new Error(`unknown argument ${argv[i]}`);
    }
    return flags;
}

function main(argv, deps = {}) {
    let flags;
    try {
        flags = parseArgs(argv);
    } catch (e) {
        process.stderr.write(`error: ${e.message}\n${USAGE}\n`);
        return 2;
    }
    if (flags.help) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }
    try {
        const bundle = gather(path.resolve(flags.repo || '.'), {
            base: flags.base,
            pr: flags.pr && Number(flags.pr),
            context: flags.context === undefined ? undefined : Number(flags.context),
            prInfo: flags['no-pr'] ? () => ({ error: 'skipped (--no-pr)' }) : deps.prInfo,
        });
        process.stdout.write(`${flags.json ? JSON.stringify(bundle, null, 1) : render(bundle)}\n`);
        return 0;
    } catch (e) {
        process.stderr.write(`error: ${e.message}\n`);
        return 2;
    }
}

module.exports = {
    isComment, parseDiff, looksLikeSymbol, declaredNames, vanishedCandidates, isGenericName,
    parseArgs, resolveExclusions, isLivingDoc, batches, commentBlocks, gather, render, main,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
