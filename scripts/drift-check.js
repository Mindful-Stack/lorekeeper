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
    '.yml', '.yaml', '.tf', '.vue', '.svelte', '.toml', '.rb', '.lua', '.hs',
]);
const DOC_EXTS = new Set(['.md', '.mdx']);

// Line-comment markers by extension; block-comment continuation lines ("* x") and openers
// ("/*", "<!--", '"""') start a comment line in every code file.
const SLASH_EXTS = new Set([
    '.cs', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.go', '.java', '.kt', '.rs',
    '.scss', '.razor', '.cshtml', '.vue', '.svelte', '.tf',
]);
const HASH_EXTS = new Set(['.py', '.sh', '.ps1', '.yml', '.yaml', '.tf', '.toml', '.rb']);
const DASH_EXTS = new Set(['.sql', '.lua', '.hs']);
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

// NUL-delimited output (`-z`): paths come back verbatim, whatever characters they hold.
function gitZ(repo, args, ok) {
    return git(repo, args, ok).split('\0').filter((l) => l !== '');
}

// A path handed to git as itself, never as a glob or magic pathspec.
const literal = (p) => `:(literal)${p}`;

// Git C-quotes a path holding a quote, backslash or control character, even with
// core.quotepath=off: `"src/a\tb.cs"`. Octal escapes are UTF-8 bytes.
const C_ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
function unquotePath(s) {
    if (!(s.length >= 2 && s.startsWith('"') && s.endsWith('"'))) return s;
    const bytes = [];
    const body = s.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c !== '\\') {
            // A raw span is encoded whole, so a surrogate pair stays one character.
            let j = i;
            while (j < body.length && body[j] !== '\\') j++;
            bytes.push(...Buffer.from(body.slice(i, j), 'utf8'));
            i = j - 1;
            continue;
        }
        const next = body[++i];
        if (/[0-7]/.test(next)) {
            bytes.push(parseInt(body.slice(i, i + 3), 8));
            i += 2;
        } else bytes.push(C_ESCAPES[next] === undefined ? next.charCodeAt(0) : C_ESCAPES[next]);
    }
    return Buffer.from(bytes).toString('utf8');
}

// `git diff --name-status -z`: [[status, path]] or [[status, from, to]] for renames and copies.
function parseNameStatus(tokens) {
    const out = [];
    for (let i = 0; i < tokens.length;) {
        const st = tokens[i++];
        out.push(st[0] === 'R' || st[0] === 'C' ? [st, tokens[i++], tokens[i++]] : [st, tokens[i++]]);
    }
    return out;
}

// `git status --porcelain -z`: the tracked paths with changes; a rename's source follows it.
function parsePorcelain(tokens) {
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
        const xy = tokens[i].slice(0, 2);
        if (xy !== '??') out.push(tokens[i].slice(3));
        if (xy[0] === 'R' || xy[0] === 'C') i++;
    }
    return out.sort();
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

function isWholeComment(line, ext) {
    const s = line.trim();
    if (!s) return false;
    if (s.startsWith('//') || BLOCK_STARTS.some((b) => s.startsWith(b))) return true;
    if (HASH_EXTS.has(ext) && s.startsWith('#') && !s.startsWith('#!')) return true;
    return DASH_EXTS.has(ext) && s.startsWith('--');
}

const JS_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte']);
const CS_EXTS = new Set(['.cs', '.razor', '.cshtml']);
// In shell, PowerShell and YAML `#` starts a comment only at the start of a word: `$#`,
// `${#a}` and `a#b` are code.
const WORD_HASH_EXTS = new Set(['.sh', '.ps1', '.yml', '.yaml']);
// After these (or nothing) a `/` in JavaScript starts a regex literal, not a division.
// `<` and `>` are left out: after them a `/` is a JSX closing tag (`</div>`) or `/>`.
const REGEX_AFTER = new Set('(,=:[!&|?{};+-*%~^'.split(''));
const REGEX_KEYWORDS = /\b(?:return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;

// The line-comment markers of a file with extension `ext`.
// Files whose /* … */ block comments scanLine cuts out.
const BLOCK_EXTS = new Set([...SLASH_EXTS, '.css', '.sql']);

function lineMarkers(ext) {
    const m = [];
    if (SLASH_EXTS.has(ext)) m.push('//');
    if (HASH_EXTS.has(ext)) m.push('#');
    if (DASH_EXTS.has(ext)) m.push('--');
    return m;
}

// Splits a line into its code and whether it holds a comment. Closed `/* … */` comments are
// cut out and the code after them kept; a line comment or an unclosed block ends the code.
// String literals ("…", '…', `…` with backslash escapes; C# @"…" with doubled quotes) and
// JavaScript regex literals are code, whatever they contain. In Rust `'` is a lifetime.
function scanLine(line, ext) {
    const markers = lineMarkers(ext);
    const blocks = BLOCK_EXTS.has(ext);
    if (!markers.length && !blocks) return { code: line, comment: false };
    const quotes = ext === '.rs' ? '"' : '"\'`';
    let code = '';
    let comment = false;
    // The last few characters of code before any blanks, kept as we go so a long line
    // stays linear; a blank run between them counts as one space.
    let tail = '';
    let gap = false;
    let regexOk = true; // once a "regex" ran off the end of the line, none can close
    const append = (t) => {
        code += t;
        const trimmed = t.trimEnd();
        if (trimmed) tail = (tail + (gap ? ' ' : '') + trimmed).slice(-16);
        gap = trimmed.length < t.length;
    };
    const prevCode = () => tail;
    for (let i = 0; i < line.length;) {
        const c = line[i];
        if (quotes.includes(c)) {
            const verbatim = CS_EXTS.has(ext) && c === '"'
                && (line[i - 1] === '@' || (line[i - 1] === '$' && line[i - 2] === '@'));
            let j = i + 1;
            while (j < line.length) {
                if (verbatim && line[j] === '"' && line[j + 1] === '"') j += 2;
                else if (!verbatim && line[j] === '\\') j += 2;
                else if (line[j] === c) break;
                else j++;
            }
            append(line.slice(i, j + 1));
            i = j + 1;
            continue;
        }
        // PostgreSQL dollar quoting ($$…$$, $tag$…$tag$): code, whatever it holds. A body
        // left open runs on past this line, so the rest of the line is code too.
        if (ext === '.sql' && c === '$') {
            const m = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(line.slice(i, i + 64));
            if (m) {
                const close = line.indexOf(m[0], i + m[0].length);
                const end = close < 0 ? line.length : close + m[0].length;
                append(line.slice(i, end));
                i = end;
                continue;
            }
        }
        if (blocks && line.startsWith('/*', i)) {
            const close = line.indexOf('*/', i + 2);
            comment = true;
            if (close < 0) break;
            code += ' '; // keeps `A/* x */B` two names
            i = close + 2;
            continue;
        }
        if (JS_EXTS.has(ext) && c === '/' && line[i + 1] !== '/' && line[i + 1] !== '*') {
            const prev = prevCode();
            const postfix = prev.endsWith('++') || prev.endsWith('--'); // `n++ / 2` divides
            if (regexOk && !postfix && (!prev || prev.endsWith('=>') || REGEX_AFTER.has(prev[prev.length - 1]) || REGEX_KEYWORDS.test(prev))) {
                let j = i + 1;
                let inClass = false;
                while (j < line.length) {
                    if (line[j] === '\\') j++;
                    else if (line[j] === '[') inClass = true;
                    else if (line[j] === ']') inClass = false;
                    else if (line[j] === '/' && !inClass) break;
                    j++;
                }
                // An unclosed "regex" was a division after all; read on as code.
                if (j < line.length) {
                    append(line.slice(i, j + 1));
                    i = j + 1;
                    continue;
                }
                regexOk = false;
            }
        }
        const atLineMarker = markers.some((mk) => line.startsWith(mk, i));
        if (atLineMarker) {
            const shebang = c === '#' && line[i + 1] === '!' && !line.slice(0, i).trim();
            const wordStart = c !== '#' || !WORD_HASH_EXTS.has(ext) || i === 0
                || /\s/.test(line[i - 1]) || ((ext === '.sh' || ext === '.ps1') && ';&|()'.includes(line[i - 1]));
            if (!shebang && wordStart) {
                comment = true;
                break;
            }
        }
        append(c);
        i++;
    }
    return { code, comment };
}

// A line that is or holds a comment: `code;  // note` counts.
function isComment(line, ext) {
    return isWholeComment(line, ext) || scanLine(line, ext).comment;
}

// The code on a line, without its comments: '' for a comment line, otherwise the line with
// closed block comments cut out and any trailing comment dropped.
function codePart(line, ext) {
    const s = line.trim();
    const blockThenCode = BLOCK_EXTS.has(ext) && s.startsWith('/*') && s.includes('*/');
    if (isWholeComment(line, ext) && !blockThenCode) return '';
    return scanLine(line, ext).code;
}

// Splits a unified diff into { path: { hunks: [[newStart, newLen]], added, removed } }. Paths
// are the new side; a deleted file is keyed on its old path and flagged `deleted`, so the
// symbols it took with it still count as removed.
//
// Hunk bodies are read by counting down the old/new lengths from each `@@` header, so a
// removed SQL comment (`-- x` shows up as `--- x`) or an added `++ x` line is never mistaken
// for a file header.
function headerPath(line) {
    const p = line.slice(4);
    return p.startsWith('"') ? unquotePath(p) : p.replace(/\t.*$/, '');
}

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
            const p = headerPath(line);
            oldPath = p === '/dev/null' ? null : (p.startsWith('a/') ? p.slice(2) : p);
        } else if (line.startsWith('+++ ')) {
            let p = headerPath(line);
            if (p.startsWith('b/')) p = p.slice(2);
            if (p === '/dev/null') {
                if (oldPath === null) cur = null;
                else {
                    files[oldPath] = files[oldPath] || { hunks: [], added: [], removed: [], deleted: true };
                    cur = files[oldPath];
                }
            } else {
                files[p] = files[p] || { hunks: [], added: [], removed: [] };
                delete files[p].deleted; // a typechange is a delete and an add of one path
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

// Identifiers present in removed lines but absent from added lines. The caller passes code
// only (see codePart), so prose that names a symbol neither seeds nor hides it.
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
        const declaresKb = (m) => m.knowledge_base || (Array.isArray(m.shared_knowledge_bases) && m.shared_knowledge_bases.length);
        if (declares(path.join(homes.root, 'household.json'), declaresKb)) kbSource = 'manifest';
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

// The path's text when it is a regular file inside `root`; never through a symlink, neither
// the file itself nor a directory on the way to it. Null otherwise.
function readInside(root, rel) {
    const abs = path.join(root, rel);
    try {
        if (!fs.lstatSync(abs).isFile()) return null;
        if (inside(root, fs.realpathSync(abs)) === null) return null;
        return fs.readFileSync(abs, 'utf8');
    } catch (e) {
        return null;
    }
}

function isRegularInside(root, rel) {
    const abs = path.join(root, rel);
    try {
        return fs.lstatSync(abs).isFile() && inside(root, fs.realpathSync(abs)) !== null;
    } catch (e) {
        return false;
    }
}

function commentsNearHunks(repo, p, hunks, context) {
    const ext = extOf(p);
    if (!CODE_EXTS.has(ext)) return [];
    const text = readInside(repo, p);
    if (text === null) return [];
    const lines = text.split(/\r?\n/);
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

const wordRe = (w) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(w)}(?![\\p{L}\\p{N}_])`, 'u');

// git grep -w for many words; returns Map(word -> [[path, line, text]]). The paths are passed
// as literal pathspecs in batches so a large repo can't overflow argv; `-z` keeps a `:` in a
// path from splitting the row. git grep exits 1 for "no match", anything above is an error.
function grepWords(repo, words, paths) {
    const out = new Map();
    if (!words.size || !paths.length) return out;
    const args = ['grep', '-z', '-n', '--no-column', '-w', '-I', '-F', '--no-color', '--untracked'];
    for (const w of [...words].sort()) args.push('-e', w);
    const res = new Map([...words].map((w) => [w, wordRe(w)]));
    for (const chunk of batches(paths.map(literal))) {
        const raw = git(repo, [...args, '--', ...chunk], [0, 1]);
        const row = /([^\0]*)\0(\d+)\0([^\n]*)\n/gy;
        let m;
        while ((m = row.exec(raw))) {
            const text = m[3].replace(/\r$/, '');
            for (const [w, re] of res) {
                if (re.test(text)) {
                    if (!out.has(w)) out.set(w, []);
                    out.get(w).push([m[1], Number(m[2]), text.trim()]);
                }
            }
        }
    }
    return out;
}

function prInfo(repo, pr) {
    const args = ['pr', 'view', ...(pr ? [String(pr)] : []), '--json', 'number,title,body,url,baseRefName,headRefName,headRefOid'];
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

    // merge-base vs working tree: includes uncommitted edits to tracked files. The inventory
    // comes from name-status, so a pure rename, an empty file or a binary file is listed even
    // though the patch has no ---/+++ headers for it; the patch only supplies hunks and lines.
    // Prefixes are pinned so diff.mnemonicPrefix / diff.noprefix in the user's git config
    // can't change how paths are read, and -M so diff.renames can't either.
    const DIFF_OPTS = ['--no-color', '--no-ext-diff', '-M'];
    const patch = parseDiff(git(root, ['diff', '-U0', '--no-textconv', ...DIFF_OPTS, '--src-prefix=a/', '--dst-prefix=b/', mb]));
    const entries = parseNameStatus(gitZ(root, ['diff', '--name-status', '-z', ...DIFF_OPTS, mb]));
    const diff = Object.create(null);
    const lines = (p) => patch[p] || { hunks: [], added: [], removed: [] };
    for (const [st, from, to] of entries) {
        if (st[0] === 'D') diff[from] = { ...lines(from), deleted: true };
        else diff[to || from] = { ...lines(to || from), deleted: false, ...(to ? { oldPath: from } : {}) };
    }
    const renames = entries.filter((r) => r[0][0] === 'R' || r[0][0] === 'D');
    const oldPaths = renames.map((r) => r[1]);

    // New files git doesn't track yet are invisible to `git diff`. Count their lines as added
    // so a symbol moved into one isn't reported as vanished, and so their declarations feed
    // the doc search. Their own comments were written with the code, so they aren't listed as
    // drift candidates.
    // Untracked status is kept apart from the diff entry: an untracked file at a path whose
    // deletion is staged adds its lines but leaves the deletion and its removed lines alone.
    const untracked = gitZ(root, ['ls-files', '-z', '--others', '--exclude-standard']);
    const untrackedListed = [];
    for (const p of untracked) {
        const ext = extOf(p);
        if (!CODE_EXTS.has(ext) && !DOC_EXTS.has(ext)) continue;
        untrackedListed.push(p);
        // Listed as git reports it; only the content read is guarded (a symlink is not read).
        const text = readInside(root, p);
        const added = text === null ? [] : text.split(/\r?\n/);
        if (diff[p]) diff[p].added = diff[p].added.concat(added);
        else diff[p] = { hunks: [], added, removed: [], isNew: true };
    }

    const uncommitted = parsePorcelain(gitZ(root, ['status', '--porcelain', '-z']));

    // Only regular files inside the checkout are searched or read: a symlink could point
    // anywhere on the machine.
    const exclusions = resolveExclusions(root);
    const tracked = [...gitZ(root, ['ls-files', '-z']), ...untracked];
    const living = tracked.filter((p) => isLivingDoc(p, exclusions) && isRegularInside(root, p));
    const codeFiles = tracked.filter((p) => CODE_EXTS.has(extOf(p)) && isRegularInside(root, p));

    const comments = Object.create(null);
    for (const [p, d] of Object.entries(diff)) {
        if (d.deleted) continue;
        const hits = commentsNearHunks(root, p, d.hunks, context);
        if (hits.length) comments[p] = hits;
    }

    const removedAll = Object.values(diff).flatMap((d) => d.removed);
    const addedAll = Object.values(diff).flatMap((d) => d.added);
    // Candidates come from removed code, minus comments; prose the branch removed or added
    // (a doc, an ADR, a comment) neither seeds a candidate nor hides one.
    // A renamed file's removed lines are read as its old path, its added lines as its new one.
    const code = (side) => Object.entries(diff).flatMap(([p, d]) => {
        const ext = extOf(side === 'removed' && d.oldPath ? d.oldPath : p);
        return CODE_EXTS.has(ext) ? d[side].map((l) => codePart(l, ext)) : [];
    });
    const allCands = [...vanishedCandidates(code('removed'), code('added'))].sort();
    const cands = allCands.slice(0, maxVanished);

    // A candidate truly vanished only if no code line still uses it in its code part (a call
    // with a trailing comment still counts). Then any prose mention of it is suspect.
    const uses = codeFiles.length ? grepWords(root, new Set(cands), codeFiles) : new Map();
    const docUses = living.length ? grepWords(root, new Set(cands), living) : new Map();
    const vanished = Object.create(null);
    for (const w of cands) {
        const hits = uses.get(w) || [];
        const re = wordRe(w);
        if (hits.some(([p, , t]) => re.test(codePart(t, extOf(p))))) continue; // still used in code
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
            const txt = readInside(root, p);
            if (txt === null) continue;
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
        untracked: untrackedListed.sort(),
        exclusions,
        comments,
        vanished,
        docs,
        vanishedChecked: cands.length,
        vanishedTotal: allCands.length,
        head: git(root, ['rev-parse', 'HEAD']).trim(),
        pr: prData,
    };
}

// The bundle as `--json` prints it: the workspace CLI's snake_case keys, in its order, so a
// consumer of the old CLI keeps every field. `exclusions` and `head` are new.
function toJson(b) {
    return {
        repo: b.repo,
        base: b.base,
        merge_base: b.mergeBase,
        changed_files: b.changedFiles,
        deleted: b.deleted,
        renamed_or_deleted: b.renamedOrDeleted,
        uncommitted: b.uncommitted,
        untracked: b.untracked,
        comments: b.comments,
        vanished: b.vanished,
        docs: b.docs,
        vanished_checked: b.vanishedChecked,
        vanished_total: b.vanishedTotal,
        pr: b.pr,
        exclusions: {
            adr: b.exclusions.adr,
            kb: b.exclusions.kb,
            adr_source: b.exclusions.adrSource,
            kb_source: b.exclusions.kbSource,
        },
        head: b.head,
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
    const nChanged = b.changedFiles.filter((p) => !b.untracked.includes(p)).length;
    let files = `${nChanged} changed file${nChanged === 1 ? '' : 's'}`;
    if (nNew) files += `, ${nNew} untracked`;
    const o = [`# Drift candidates — ${b.repo}`, `base \`${b.base}\` (merge-base ${b.mergeBase}), ${files}`];
    const skipped = [...b.exclusions.adr, ...b.exclusions.kb];
    const source = `ADR home: ${b.exclusions.adrSource === 'manifest' ? 'from the manifest' : 'default, none declared'}; knowledge base: ${b.exclusions.kbSource === 'manifest' ? 'from the manifest' : 'default, none declared'}`;
    o.push(skipped.length
        ? `Skipped as snapshots or a separate update flow (${source}): ${skipped.map((x) => `\`${x}/\``).join(', ')}`
        : `Skipped as snapshots: none (${source})`, '');
    if (b.uncommitted.length || b.untracked.length) {
        o.push('**Working-tree changes** — comments and docs are checked against these; the PR does not have them, so mark findings that depend on them:',
            `- uncommitted: ${b.uncommitted.join(', ') || '—'}`,
            `- untracked (new): ${b.untracked.join(', ') || '—'}`, '');
    }
    // Local commits can be ahead of (or behind) what the PR holds even when the tree is clean.
    if (b.pr && b.pr.headRefOid && b.head && b.pr.headRefOid !== b.head) {
        o.push(`**Local HEAD ${b.head.slice(0, 12)} is not the PR head ${b.pr.headRefOid.slice(0, 12)}** — check the PR body against \`gh pr diff ${b.pr.number}\`, not local commits.`, '');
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
        process.stdout.write(`${flags.json ? JSON.stringify(toJson(bundle), null, 1) : render(bundle)}\n`);
        return 0;
    } catch (e) {
        process.stderr.write(`error: ${e.message}\n`);
        return 2;
    }
}

module.exports = {
    isComment, codePart, parseDiff, unquotePath, parseNameStatus, looksLikeSymbol, declaredNames, vanishedCandidates, isGenericName,
    parseArgs, resolveExclusions, isLivingDoc, batches, commentBlocks, gather, toJson, render, main,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
