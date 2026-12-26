// scripts/__tests__/helpers/reeve-smoke.js — the real-planner smoke's pure parts (reeve-real-server.test.js runs it):
// the Commands table of references/reeve-cli.md, the coverage of test/fixtures/reeve-real/commands.json, placeholder
// binding, the shape checks on the planner's and the fake's answers, and the content checks an entry may add (`checks`,
// and `replay` for a command that must answer the same when run again).
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const JSON_TYPES = ['null', 'array', 'object', 'string', 'number', 'boolean'];
const FIX_FAKE = 'fix test/fixtures/reeve-bin/reeve';

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v; // JSON.parse yields only object, string, number and boolean besides
}
const firstLine = (text) => String(text || '').trim().split('\n')[0];
function envelopeOf(stdout) {
  try { const e = JSON.parse(stdout); return e && typeof e.outcome === 'string' ? e : null; } catch { return null; }
}

// Every body row of the table under `## Commands` as { row, read }: its two cells, with the Markdown escape `\|` read as
// `|`. PROPERTY: rows of any other table, the header and the separator are never returned.
function commandRows(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.trim() === '## Commands');
  if (start < 0) throw new Error('references/reeve-cli.md has no "## Commands" heading');
  const rows = [];
  let inTable = false;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    if (!line.startsWith('|')) { if (inTable) break; continue; }
    inTable = true;
    const [, row, read = ''] = line.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    if (row === 'Command' || /^:?-+:?$/.test(row)) continue;
    rows.push({ row, read });
  }
  return rows;
}

const flagsIn = (text) => [...new Set(text.match(/--[a-z][a-z-]*/g) || [])];
const runsOf = (entry) => [entry.argv, ...(entry.alternates || [])];
// A command's words: one (`search`, `apply`) or two (`story ls`), the leading words before a placeholder or a flag.
function commandWords(text) {
  const out = [];
  for (const w of text.trim().split(/\s+/)) {
    if (out.length === 2 || w.startsWith('<') || w.startsWith('-')) break;
    out.push(w);
  }
  return out.join(' ');
}

// The command forms a row names: every `reeve …` span is one (its required flags are those outside `[…]`), and an
// "(or `--flag <V>`)" suffix is the form before it with its first flag replaced by --flag (`comment add --story`).
// PROPERTY: two forms of one row differ in at least one required flag, so a run can cover only one of them.
function formsOf(row) {
  const forms = [];
  for (const m of row.matchAll(/`reeve ([^`]*)`|\(or `(--[a-z][a-z-]*)([^`]*)`\)/g)) {
    if (m[1] !== undefined) {
      forms.push({ label: m[1], words: commandWords(m[1]), required: flagsIn(m[1].replace(/\[[^\]]*\]/g, '')) });
    } else {
      const base = forms[forms.length - 1];
      forms.push({ label: `${base.words} ${m[2]}${m[3]}`, words: base.words, required: [m[2], ...base.required.slice(1)] });
    }
  }
  return forms;
}

// Children of a `{a, b[], c: {d}}` span, as paths under `base`.
function braced(text, base) {
  const out = [];
  const body = text.trim().replace(/^\{/, '').replace(/\}$/, '');
  let depth = 0, cur = '';
  const items = [];
  for (const ch of body) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === ',' && depth === 0) { items.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) items.push(cur);
  for (const item of items) {
    const m = /^\s*([a-z_]+(?:\[\])?)\s*(?::\s*(\{.*\}))?\s*$/s.exec(item);
    if (!m) throw new Error(`cannot read "${item}" in ${text}`);
    const p = `${base}.${m[1]}`;
    out.push(p);
    if (m[2]) out.push(...braced(m[2], p));
  }
  return out;
}
// A path with no field after the base (`value`, `value[]`) is its own parent: `.x` after it is `value.x`.
const parentOf = (p) => (p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : p);
// Backticked words in a Read cell that are prose, not fields. Any other span that is not classified is an error.
const PROSE = new Set(['validation', 'story', 'reeve link ls', 'relates-to']); // 'reeve link ls': a command a Read cell points at; 'relates-to': an item link name; never a field
// The field paths a Read cell names, nesting and relative fields kept. Spans are read left to right:
// - `value…` followed by ":" is a base (`value[]`: …): later bare names and `{…}` right after the ":" are under it;
// - `value…` otherwise is an absolute path; `.x` replaces the last path's final field (`value.brief`, `.owner`);
// - `a.b` (no leading `value`) is under the base (`story.key` after `value[]`: …);
// - a bare name is a field only in the base's list (`value[]`: `key`, `title`): after the ":" or after a "," with at
//   most a parenthetical before it; elsewhere it is prose (`a \`validation\` error`, "kind \`story\`");
// - `{a, b[], c: {d}}` lists children: of the base right after its ":", otherwise of the last path (`closed` …
//   `{at, by, reason}`).
function readPaths(cell) {
  const spans = [...cell.matchAll(/`([^`]*)`/g)];
  const paths = [];
  let base = 'value';
  let last = null;
  let inList = false;
  let prevWasBase = false;
  const absolute = (span) => /^value(\[\]|\.|$)/.test(span);
  spans.forEach((m, i) => {
    const span = m[1];
    const from = i ? spans[i - 1].index + spans[i - 1][0].length : 0;
    const before = cell.slice(from, m.index);
    const after = cell.slice(m.index + m[0].length, i + 1 < spans.length ? spans[i + 1].index : cell.length);
    const afterBase = prevWasBase && /^\s*:\s*$/.test(before);
    inList = afterBase || (inList && /^\s*(\([^)]*\))?\s*,\s*$/.test(before));
    prevWasBase = false;
    if (absolute(span) && /^\s*:/.test(after)) {
      base = span; last = span; paths.push(span); prevWasBase = true;
    } else if (span.startsWith('{')) {
      const parent = afterBase ? base : last;
      if (!parent) throw new Error(`readPaths: ${span} has no field to belong to in ${cell}`);
      paths.push(...braced(span, parent));
    } else if (absolute(span)) {
      last = span; paths.push(span);
    } else if (span.startsWith('.')) {
      if (!last) throw new Error(`readPaths: ${span} has no field to follow in ${cell}`);
      last = parentOf(last) + span; paths.push(last);
    } else if (span.includes('.')) {
      last = `${base}.${span}`; paths.push(last);
    } else if (inList && /^[a-z_]+(\[\])?$/.test(span)) {
      last = `${base}.${span}`; paths.push(last);
    } else if (!PROSE.has(span)) {
      throw new Error(`readPaths: cannot classify \`${span}\` in ${cell} (a field outside the base's list, or prose to add to PROSE)`);
    }
  });
  return paths;
}
// PROPERTY: a path the cell names is reached only by a read equal to it or below it (`value[].readiness.reasons[]` by
// `value[].readiness.reasons[].reason`); a read of the parent alone (`value[].record`) does not reach `value[].record.kind`.
const reaches = (read, p) => read === p || read.startsWith(`${p}.`) || read.startsWith(`${p}[`);

// A Read cell that says "the same fields" (`decision show`: "`value`: one decision, the same fields") names the fields
// of the nearest earlier row for the same item (`decision ls`), with that list's `value[]` read as the one item's
// `value`; the list entry's waivers carry over the same way. PROPERTY: a field added to the list's Read is also
// required of the show entry, and deleting a show read fails coverage (review round 3).
const SAME = /\bthe same fields\b/;
const asOne = (p) => p.replace(/^value\[\]/, 'value');
function cellPaths(rows, ref, entries) {
  const own = readPaths(ref.read);
  if (!SAME.test(ref.read)) return { paths: own, waived: {} };
  const item = ref.row.split(' ')[1];
  const src = rows.slice(0, rows.indexOf(ref)).reverse().find((x) => x.row.split(' ')[1] === item && !SAME.test(x.read));
  if (!src) throw new Error(`${ref.row}: "the same fields" names no earlier ${item} row`);
  if (!src.read.startsWith('`value[]`')) throw new Error(`${ref.row}: "the same fields" source ${src.row} does not read a value[] list`);
  const srcEntry = entries.find((e) => e.row === src.row);
  const waived = Object.fromEntries(Object.entries((srcEntry && srcEntry.unread) || {}).map(([k, v]) => [asOne(k), v]));
  return { paths: [...new Set([...own, ...readPaths(src.read).map(asOne)])], waived };
}

// Every row has exactly one entry and every entry names a row; every form of the row is covered by exactly one run and
// every run matches exactly one form, uses only the row's flags and ends with --json; the entry reads something, every
// path in the row's Read cell (readPaths) is reached by a read path or waived in `unread` (with a reason), and a waiver names
// something the cell has and no read reaches; every read has a JSON type and every type a read; every may_be_empty
// path is an array the entry reads.
function coverageProblems(rows, fixture) {
  const problems = [];
  (fixture.seed || []).forEach((step, i) => {
    if (step.argv[step.argv.length - 1] !== '--json') problems.push(`seed step ${i + 1} must end with --json`);
  });
  for (const { row } of rows) {
    const n = fixture.entries.filter((e) => e.row === row).length;
    if (n !== 1) problems.push(`${n} entries for the row ${row} (want exactly 1)`);
  }
  for (const e of fixture.entries) {
    const ref = rows.find((x) => x.row === e.row);
    if (!ref) { problems.push(`an entry names no row of the Commands table: ${e.row}`); continue; }
    const forms = formsOf(e.row);
    const hits = forms.map(() => 0);
    const flags = new Set(flagsIn(e.row));
    for (const argv of runsOf(e)) {
      const shown = `"${argv.join(' ')}"`;
      const has = new Set(argv.filter((a) => a.startsWith('--')));
      const match = forms.flatMap((f, i) => (f.words === argv.slice(0, f.words.split(' ').length).join(' ') && f.required.every((x) => has.has(x)) ? [i] : []));
      if (match.length !== 1) problems.push(`${e.row}: run ${shown} matches ${match.length} of the row's forms (want exactly 1)`);
      else hits[match[0]] += 1;
      if (argv[argv.length - 1] !== '--json') problems.push(`${e.row}: run ${shown} must end with --json`);
      for (const a of has) if (!flags.has(a)) problems.push(`${e.row}: ${a} is not in the row`);
    }
    forms.forEach((f, i) => {
      if (hits[i] === 0) problems.push(`${e.row}: no run covers the form ${f.label}`);
      if (hits[i] > 1) problems.push(`${e.row}: ${hits[i]} runs cover the form ${f.label}`);
    });
    if (!e.reads.length) problems.push(`${e.row}: the entry reads nothing`);
    const { paths: named, waived } = cellPaths(rows, ref, fixture.entries);
    const reached = (p) => e.reads.some((read) => reaches(read, p));
    const unread = e.unread || {};
    for (const n of named) {
      if (!reached(n) && !(n in unread) && !(n in waived)) problems.push(`${e.row}: the reference's Read names ${n}, which no read reaches (read it, or list it in unread with a reason)`);
    }
    for (const [n, why] of Object.entries(unread)) {
      if (typeof why !== 'string' || !why.trim()) problems.push(`${e.row}: unread ${n} needs a reason (a non-empty string)`);
      if (!named.includes(n)) problems.push(`${e.row}: unread ${n} is not in the reference's Read`);
      if (reached(n)) problems.push(`${e.row}: unread ${n} is read`);
    }
    const types = e.types || {};
    for (const r of e.reads) if (!(r in types)) problems.push(`${e.row}: read ${r} has no declared type`);
    for (const [p, t] of Object.entries(types)) {
      if (!e.reads.includes(p)) problems.push(`${e.row}: type for ${p}, which is not read`);
      for (const one of t.split('|')) if (!JSON_TYPES.includes(one)) problems.push(`${e.row}: ${p}: ${one} is not a JSON type`);
    }
    for (const p of e.may_be_empty || []) {
      if (!p.endsWith('[]') || !e.reads.some((r) => r === p || r.startsWith(`${p}.`))) problems.push(`${e.row}: may_be_empty ${p} names no array the entry reads`);
    }
  }
  for (const e of fixture.entries) {
    const replay = e.replay || {};
    for (const [where, list] of [['checks', e.checks], ['replay.checks', replay.checks]]) {
      (list || []).forEach((c, i) => {
        const at = `${e.row}: ${where}[${i}]`;
        const kinds = CHECK_KINDS.filter((k) => c && k in c);
        if (!c || typeof c.at !== 'string' || !c.at) { problems.push(`${at} needs \`at\`, the array it reads (a path ending in []) or the object`); return; }
        if (c.at.endsWith('[]')) {
          if (!e.reads.some((r) => r === c.at || r.startsWith(`${c.at}.`))) problems.push(`${at}: ${c.at} names no array the entry reads`);
        } else if (!e.reads.some((r) => r.startsWith(`${c.at}.`))) problems.push(`${at}: ${c.at} names no object the entry reads a field of (an array's path ends in [])`);
        if ('run' in c && (where !== 'checks' || !Number.isInteger(c.run) || c.run < 0 || c.run >= runsOf(e).length)) problems.push(`${at}: run ${JSON.stringify(c.run)} names no run of the entry`);
        if (kinds.length !== 1) problems.push(`${at} needs exactly one of ${CHECK_KINDS.join(', ')}`);
        else if (!c[kinds[0]] || typeof c[kinds[0]] !== 'object' || !Object.keys(c[kinds[0]]).length) problems.push(`${at}: ${kinds[0]} needs at least one field to compare`);
      });
    }
    if ('replay' in e && (!Array.isArray(replay.same) || !replay.same.length)) problems.push(`${e.row}: replay needs \`same\`, the paths a second run must answer unchanged`);
    for (const p of replay.same || []) if (!e.reads.includes(p)) problems.push(`${e.row}: replay.same ${p} is not read`);
  }
  (fixture.refusals || []).forEach((x, i) => {
    if (!Array.isArray(x.argv) || x.argv[x.argv.length - 1] !== '--json') problems.push(`refusal ${i + 1} must end with --json`);
    if (typeof x.reason !== 'string' || !x.reason) problems.push(`refusal ${i + 1} needs the reason it expects`);
  });
  return problems;
}

// `{{name}}` and `{{name.field}}` from the scope; PROPERTY: an unbound or non-scalar placeholder is an error, never text.
function bind(argv, scope) {
  return argv.map((a) => a.replace(/\{\{([^}]+)\}\}/g, (_, name) => {
    const v = name.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), scope);
    if (v === undefined || v === null) throw new Error(`unbound {{${name}}} (an earlier step failed or never bound it)`);
    if (typeof v === 'object') throw new Error(`{{${name}}} is an object; name one of its fields`);
    return String(v);
  }));
}

// Every value a read path reaches in an envelope. `x[]` expands every element of the array x.
// PROPERTY: a missing key, a non-array under `[]` and an empty array are each reported, never skipped silently.
function walk(root, spec) {
  const segs = spec.split('.');
  const out = { types: new Set(), missing: [], notArray: [], empty: [] };
  let nodes = [{ at: '', v: root }];
  segs.forEach((seg, k) => {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(\[\])?$/.exec(seg);
    if (!m) throw new Error(`bad segment "${seg}" in ${spec}`);
    const [, key, many] = m;
    const next = [];
    for (const { at, v } of nodes) {
      const here = at ? `${at}.${key}` : key;
      if (v === null || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, key)) { out.missing.push(here); continue; }
      if (!many) { next.push({ at: here, v: v[key] }); continue; }
      if (!Array.isArray(v[key])) { out.notArray.push(here); continue; }
      if (v[key].length === 0) out.empty.push({ pattern: segs.slice(0, k + 1).join('.'), at: `${here}[]` });
      v[key].forEach((x, i) => next.push({ at: `${here}[${i}]`, v: x }));
    }
    nodes = next;
  });
  for (const { v } of nodes) out.types.add(typeOf(v));
  return out;
}
const valueAt = (root, spec) => spec.split('.').reduce((o, k) => (o === null || typeof o !== 'object' ? undefined : o[k]), root);

// Every value a path reaches, in order (`x[]`: every element); a missing key contributes nothing.
function valuesAt(root, spec) {
  let nodes = [root];
  for (const seg of spec.split('.')) {
    const many = seg.endsWith('[]');
    const key = many ? seg.slice(0, -2) : seg;
    nodes = nodes.flatMap((v) => {
      if (v === null || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, key)) return [];
      return many ? (Array.isArray(v[key]) ? v[key] : []) : [v[key]];
    });
  }
  return nodes;
}
// What an answer holds, beyond its shape. A check names an array (`at`) and fields of its elements (dotted paths, their
// values bound from the side's own scope like an argv): `some`, an element has every field so; `none`, no element
// has; `all`, every element has, and there is at least one. An `at` without `[]` names one object (`value` of a show),
// judged as an array of that one element. A value that is one placeholder and nothing else is the bound value itself,
// so a number compares as a number (`{{bet.id}}`); a placeholder inside other text binds as text. PROPERTY: an answer
// that returns a removed element, drops a survivor, reports `created` the wrong way or shows another item than the one
// asked for is a problem, where the type checks alone pass it.
// `{{named.<name>}}` is the key the same answer's `value.items[]` gives that plan name, so a check can tie an apply's
// ends to the items it made: an answer whose ends are all consistently reversed fails, where levels alone pass it.
const CHECK_KINDS = ['some', 'none', 'all'];
const boundValue = (v, scope) => {
  const whole = /^\{\{([^}]+)\}\}$/.exec(v);
  if (!whole) return bind([v], scope)[0];
  bind([v], scope); // an unbound or non-scalar placeholder is refused as bind refuses it
  return whole[1].split('.').reduce((o, k) => o[k], scope);
};
function checkProblems(env, checks, scope) {
  const problems = [];
  const items = valueAt(env, 'value.items');
  const named = Object.fromEntries((Array.isArray(items) ? items : []).filter((i) => i && typeof i.name === 'string').map((i) => [i.name, i.key]));
  const own = { ...scope, named };
  for (const c of checks || []) {
    const kind = CHECK_KINDS.find((k) => k in c);
    const want = Object.entries(c[kind]).map(([field, v]) => [field, typeof v === 'string' ? boundValue(v, own) : v]);
    // `$` is the element itself, for an array of scalars (`value.moved[]`, a list of keys).
    const fieldOf = (x, field) => (field === '$' ? x : valueAt(x, field));
    const shown = `{${want.map(([field, v]) => `${field}: ${JSON.stringify(v)}`).join(', ')}}`;
    const elements = valuesAt(env, c.at);
    const hits = elements.filter((x) => want.every(([field, v]) => fieldOf(x, field) === v)).length;
    if (kind === 'some' && hits === 0) problems.push(`no element of ${c.at} has ${shown}`);
    if (kind === 'none' && hits > 0) problems.push(`${hits} element(s) of ${c.at} have ${shown}, expected none`);
    if (kind === 'all' && (hits !== elements.length || !elements.length)) problems.push(`${hits} of ${elements.length} element(s) of ${c.at} have ${shown}, expected every one of at least one`);
  }
  return problems;
}
// The second run of an entry with `replay`: an ok answer that reaches every read with its declared type (as the first
// run's must), whose `same` paths reach exactly the values the first run's did, in the same order, whose arrays under
// them hold as many elements and the same complete records (`created` aside), and that holds the replay's own checks.
// PROPERTY: an extra or a missing element is a problem even where every compared field matches (`valuesAt` alone
// skips an element that lacks the field).
const withoutCreated = (x) => {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return x;
  const { created, ...rest } = x;
  return rest;
};
function replayProblems(entry, first, r, scope) {
  const env = envelopeOf(r.stdout);
  if (!env || env.outcome !== 'ok' || r.status !== 0) return [`the second run answered exit ${r.status}${env ? `, outcome ${env.outcome} ${env.code || ''} ${env.message || ''}`.trimEnd() : ' without an envelope'}`];
  const problems = [];
  for (const p of entry.reads) {
    const w = walk(env, p);
    for (const at of w.missing) problems.push(`the second run's answer has no ${at}`);
    for (const at of w.notArray) problems.push(`the second run's ${at} is not an array`);
    const declared = entry.types[p].split('|');
    for (const t of w.types) if (!declared.includes(t)) problems.push(`the second run's ${p} is ${t}, the fixture declares ${entry.types[p]}`);
  }
  const differs = new Set();
  for (const p of entry.replay.same) {
    const [a, b] = [valuesAt(first, p), valuesAt(env, p)];
    if (JSON.stringify(a) !== JSON.stringify(b)) { problems.push(`the second run's ${p} is ${JSON.stringify(b)}, the first run's ${JSON.stringify(a)}`); differs.add(p); }
  }
  // Each array a `same` path runs through, compared whole: its length, then (where no field above differed) its records.
  const arrays = [...new Set(entry.replay.same.filter((p) => p.includes('[]')).map((p) => p.slice(0, p.indexOf('[]') + 2)))];
  for (const at of arrays) {
    const [a, b] = [valuesAt(first, at), valuesAt(env, at)];
    if (a.length !== b.length) problems.push(`the second run's ${at} has ${b.length} element(s), the first run's ${a.length}`);
    else if (![...differs].some((p) => p.startsWith(at)) && JSON.stringify(a.map(withoutCreated)) !== JSON.stringify(b.map(withoutCreated))) {
      problems.push(`the second run's ${at} is ${JSON.stringify(b.map(withoutCreated))}, the first run's ${JSON.stringify(a.map(withoutCreated))} (created aside)`);
    }
  }
  return [...new Set(problems), ...checkProblems(env, entry.replay.checks, scope).map((x) => `the second run: ${x}`)];
}

// The planner's side of one run: exit 0, an ok envelope, every read present with a declared type, arrays non-empty
// unless listed in may_be_empty, and (when `expect`) the entry's expected values.
function realProblems(entry, r, { expect = true } = {}) {
  const env = envelopeOf(r.stdout);
  if (!env) return [`no JSON envelope on stdout (exit ${r.status}): ${firstLine(r.stderr)}`];
  if (env.outcome !== 'ok') return [`outcome ${env.outcome} (exit ${r.status}): ${[env.code, env.message, env.reasons && JSON.stringify(env.reasons)].filter(Boolean).join(' ')}`];
  if (r.status !== 0) return [`exit ${r.status} with an ok envelope: ${firstLine(r.stderr)}`];
  const problems = [];
  for (const p of entry.reads) {
    const w = walk(env, p);
    for (const at of w.missing) problems.push(`the planner's answer has no ${at}`);
    for (const at of w.notArray) problems.push(`the planner's ${at} is not an array`);
    for (const e of w.empty) {
      if (!(entry.may_be_empty || []).includes(e.pattern)) problems.push(`the planner's ${e.at} is empty, so nothing under it was checked (seed an element, or list ${e.pattern} in may_be_empty)`);
    }
    const declared = entry.types[p].split('|');
    for (const t of w.types) if (!declared.includes(t)) problems.push(`the planner's ${p} is ${t}, the fixture declares ${entry.types[p]}`);
  }
  if (expect) {
    for (const [p, want] of Object.entries(entry.expect || {})) {
      const got = valueAt(env, p);
      if (got !== want) problems.push(`the planner's ${p} is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    }
  }
  return problems;
}

// The fake's side, against the planner's envelope: every read reaches values of the same set of JSON types.
// PROPERTY: every problem names the fake as the side to fix.
function fakeProblems(entry, realEnvelope, r) {
  const env = envelopeOf(r.stdout);
  if (!env) return [`the fake answered exit ${r.status} without an envelope: ${firstLine(r.stderr)}; ${FIX_FAKE}`];
  if (env.outcome !== 'ok' || r.status !== 0) return [`the fake answered exit ${r.status}, outcome ${env.outcome} ${env.code || ''} ${env.message || ''}`.trim() + `; ${FIX_FAKE}`];
  const problems = [];
  for (const p of entry.reads) {
    const real = walk(realEnvelope, p);
    const fake = walk(env, p);
    if (fake.missing.length || fake.notArray.length) {
      for (const at of fake.missing) problems.push(`the fake's answer has no ${at} (the planner's has it); ${FIX_FAKE}`);
      for (const at of fake.notArray) problems.push(`the fake's ${at} is not an array (the planner's is); ${FIX_FAKE}`);
      continue;
    }
    const a = [...real.types].sort().join('|') || '(nothing: empty)';
    const b = [...fake.types].sort().join('|') || '(nothing: empty)';
    if (a !== b) problems.push(`${p} is ${a} from the planner but ${b} from the fake; ${FIX_FAKE}`);
  }
  return problems;
}

// One side's answer to a refusal case: exit 2 and a refused envelope whose reasons name `reason`, and, when `want` (the
// case's `with`, bound on that side) is given, one such reason carries each of its fields with that value.
// PROPERTY: an ok answer, another reason, a reason without the wanted field values or another exit status is a problem;
// `fix` (the fake's) is appended to each.
// A refusal case's `with`, bound on one side: a string as a check's value is (a lone placeholder keeps its type), any
// other literal (a number, a boolean, null) as it is.
const refusalWant = (spec, scope) => Object.fromEntries(Object.entries(spec || {}).map(([k, v]) => [k, typeof v === 'string' ? boundValue(v, scope) : v]));
function refusalProblems(reason, r, fix = '', want = {}) {
  const env = envelopeOf(r.stdout);
  const tail = fix ? `; ${fix}` : '';
  if (!env) return [`no JSON envelope on stdout (exit ${r.status}): ${firstLine(r.stderr)}${tail}`];
  const reasons = (env.reasons || []).map((x) => x && x.reason);
  if (env.outcome !== 'refused' || !reasons.includes(reason)) return [`outcome ${env.outcome} (exit ${r.status})${reasons.length ? ` ${reasons.join(', ')}` : ''}, expected refused ${reason}${tail}`];
  const fields = Object.entries(want);
  if (fields.length && !(env.reasons || []).some((x) => x && x.reason === reason && fields.every(([k, v]) => x[k] === v))) {
    return [`refused ${reason} without ${JSON.stringify(want)}: ${JSON.stringify(env.reasons)}${tail}`];
  }
  if (r.status !== 2) return [`exit ${r.status} with a refused envelope, expected 2${tail}`];
  return [];
}

// Whether the live test runs. PROPERTY: REEVE_SMOKE_SEED alone decides skipping; once it is set, a missing companion
// variable is a failure (listed), never a skip. (REEVE_URL and REEVE_TOKEN are the CLI's own sign-in variables and
// REEVE_REAL_BIN drives the reference test, so a developer shell may have them without a smoke run.)
const LIVE_COMPANIONS = ['REEVE_REAL_BIN', 'REEVE_URL', 'REEVE_TOKEN'];
function liveConfig(env) {
  if (!env.REEVE_SMOKE_SEED) return { skip: "REEVE_SMOKE_SEED is not set (the Reeve repository's `mise run skill-smoke` sets it)" };
  return { skip: false, missing: LIVE_COMPANIONS.filter((k) => !env[k]) };
}

function run(side, argv) {
  const r = spawnSync(side.bin, argv, { encoding: 'utf8', env: side.env, timeout: 60_000 });
  return { status: r.error ? `error ${r.error.code}` : r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

// The seed on both sides, then every entry in file order (its `checks` on each side's answer, and for an entry with
// `replay` the same argv once more on each side), then every refusal case. Returns one { row, problems } per
// failed seed step, one { row, problems, ran } per entry and one per refusal case (its row `refusal: reeve <argv>`). `real` and `fake` are { bin, env }; `scope` holds the seed file's values and run_id; `out` (optional) receives
// every answer as JSON; `fakeScope` (optional) overrides seed values on the fake's side only, for a seed value that is a
// planner key (`shot.story`). PROPERTY: each side binds from its own answers only, so the fake never runs on a planner key.
function runSmoke({ fixture, real, fake, scope, fakeScope = {}, expect = true, out }) {
  const scopes = { real: { ...scope }, fake: { ...scope, ...fakeScope } };
  const record = (name, data) => {
    if (!out) return;
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(data, null, 2) + '\n');
  };
  const results = [];
  fixture.seed.forEach((step, i) => {
    const problems = [];
    for (const [name, side] of [['real', real], ['fake', fake]]) {
      let argv;
      try { argv = bind(step.argv, scopes[name]); } catch (e) { problems.push(`${name}: ${e.message}`); continue; }
      const r = run(side, argv);
      record(`seed-${i + 1}-${name}`, { argv, ...r });
      const env = envelopeOf(r.stdout);
      if (r.status !== 0 || !env || env.outcome !== 'ok') problems.push(`${name}: seed step failed (exit ${r.status}): ${r.stdout.trim() || firstLine(r.stderr)}`);
      else if (step.bind) scopes[name][step.bind] = env.value;
    }
    if (problems.length) results.push({ row: `seed ${i + 1}: ${step.argv.slice(0, 2).join(' ')}`, problems });
  });
  fixture.entries.forEach((entry, i) => {
    const problems = [];
    let ran = 0; // runs whose real side answered with an envelope
    runsOf(entry).forEach((spec, j) => {
      const name = `${String(i + 1).padStart(2, '0')}-${spec.slice(0, 2).join('-')}${j ? `-${j + 1}` : ''}`;
      let rArgv;
      let fArgv;
      try { rArgv = bind(spec, scopes.real); } catch (e) { problems.push(`real: ${e.message}`); return; }
      try { fArgv = bind(spec, scopes.fake); } catch (e) { problems.push(`fake: ${e.message}`); return; }
      const r = run(real, rArgv);
      const f = run(fake, fArgv);
      record(name, { row: entry.row, real: { argv: rArgv, ...r }, fake: { argv: fArgv, ...f } });
      const rp = realProblems(entry, r, { expect });
      problems.push(...rp.map((p) => `real: ${p}`));
      const realEnv = envelopeOf(r.stdout);
      if (realEnv) ran += 1;
      if (!rp.length) problems.push(...fakeProblems(entry, realEnv, f).map((p) => `fake: ${p}`));
      // What the answers hold, each side judged on its own answer with its own keys; then the same command again.
      const fakeEnv = envelopeOf(f.stdout);
      const fakeOk = !!fakeEnv && fakeEnv.outcome === 'ok' && f.status === 0;
      const contents = (side, env, check) => {
        try { return check(env, scopes[side]); } catch (e) { return [e.message]; }
      };
      const blame = (side) => (p) => (side === 'fake' ? `fake: ${p}; ${FIX_FAKE}` : `real: ${p}`);
      // A check with `run` holds for that run only (0: argv, 1: the first alternate), for a form whose answer differs.
      const checks = (entry.checks || []).filter((c) => c.run === undefined || c.run === j);
      if (!rp.length) problems.push(...contents('real', realEnv, (env, sc) => checkProblems(env, checks, sc)).map(blame('real')));
      if (fakeOk) problems.push(...contents('fake', fakeEnv, (env, sc) => checkProblems(env, checks, sc)).map(blame('fake')));
      if (entry.replay) {
        const [r2, f2] = [!rp.length && run(real, rArgv), fakeOk && run(fake, fArgv)];
        record(`${name}-replay`, { row: entry.row, real: r2 ? { argv: rArgv, ...r2 } : null, fake: f2 ? { argv: fArgv, ...f2 } : null });
        if (r2) problems.push(...contents('real', realEnv, (env, sc) => replayProblems(entry, env, r2, sc)).map(blame('real')));
        if (f2) problems.push(...contents('fake', fakeEnv, (env, sc) => replayProblems(entry, env, f2, sc)).map(blame('fake')));
      }
      if (entry.bind && j === 0) {
        if (!rp.length) scopes.real[entry.bind] = realEnv.value;
        const fe = envelopeOf(f.stdout);
        if (fe && fe.outcome === 'ok') scopes.fake[entry.bind] = fe.value;
      }
    });
    results.push({ row: entry.row, problems, ran });
  });
  // A person's commands with the run's token: the planner and the fake must both refuse them.
  (fixture.refusals || []).forEach((x, i) => {
    const row = `refusal: reeve ${x.argv.join(' ')}`;
    const problems = [];
    let ran = 0;
    let rArgv;
    let fArgv;
    let rWant;
    let fWant;
    const wantOn = (scope) => refusalWant(x.with, scope);
    try { rArgv = bind(x.argv, scopes.real); fArgv = bind(x.argv, scopes.fake); rWant = wantOn(scopes.real); fWant = wantOn(scopes.fake); } catch (e) { results.push({ row, problems: [e.message], ran }); return; }
    const r = run(real, rArgv);
    const f = run(fake, fArgv);
    record(`refusal-${String(i + 1).padStart(2, '0')}-${x.argv.slice(0, 2).join('-')}`, { refusal: x, real: { argv: rArgv, ...r }, fake: { argv: fArgv, ...f } });
    if (envelopeOf(r.stdout)) ran += 1;
    problems.push(...refusalProblems(x.reason, r, '', rWant).map((p) => `real: ${p}`));
    problems.push(...refusalProblems(x.reason, f, FIX_FAKE, fWant).map((p) => `fake: ${p}`));
    results.push({ row, problems, ran });
  });
  return results;
}

module.exports = { refusalWant, checkProblems, replayProblems, valuesAt, refusalProblems, runSmoke, commandWords, typeOf, envelopeOf, commandRows, formsOf, readPaths, coverageProblems, runsOf, bind, walk, realProblems, fakeProblems, liveConfig };
