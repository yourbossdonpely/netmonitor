import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliError } from './errors.mjs';
import { runProgram } from './proc.mjs';
import { appendHistory, commandEnv, hashCovers, headShort, mutationFile, readRedRun, redFile, redRun, SKIP_DIRS, splitCovers, TEST_FILE, verdictOf, walk } from './verify.mjs';

// 100x verify mutate. A check that passes says little until it has been shown to fail. This plants one small defect at a time in a copy of the
// code a row covers, runs the row's own command on each, and counts how many the check noticed. A defect nobody noticed is a survivor: either the
// check misses it, or the edit changes nothing a person could observe (an equivalent defect). Only a reader can tell which, so every survivor is listed.
//
// What it cannot show. A count is about the defects it planted, never about the defects it did not. It plants one edit at a time from a fixed
// list of kinds, so a defect that needs two edits, or a kind that is not on the list, is not measured. The automatic edits read JavaScript and
// TypeScript only. For any other language --edits takes a list of edits written by hand, and the tool runs and counts them.

export const JS_FILE = /\.(?:mjs|cjs|js|jsx|ts|tsx)$/i;
const SYNTAX_CHECKED = /\.(?:mjs|cjs|js)$/i;
const BIGGEST_FILE = 400 * 1024;
const OUTPUT_KEPT = 20 * 1024;
export const DEFAULTS = { max: 300, seed: 1, jobs: 1 };

// The seconds a defect may run: from one to ten minutes. The same range is in the help, and the default is picked from it.
export const TIMEOUT = { least: 1, most: 600 };

// The numbers a command line gives: whole numbers from a least, a percent, and a range of lines. A bad one stops the run with a sentence.
export function readOptions(values) {
  const whole = (name, text, fallback, least = 1, most = null) => {
    if (text === undefined) return fallback;
    const number = Number(text);
    if (!Number.isInteger(number) || number < least || (most !== null && number > most)) throw new CliError(`--${name} must be a whole number from ${least}${most === null ? '' : ` to ${most}`}. Got "${text}".`);
    return number;
  };
  let lines = null;
  if (values.lines !== undefined) {
    const found = /^(\d+)-(\d+)$/.exec(values.lines);
    if (!found || Number(found[1]) < 1 || Number(found[1]) > Number(found[2])) throw new CliError(`--lines takes two line numbers, like --lines 40-66, the first not after the second. Got "${values.lines}".`);
    lines = { from: Number(found[1]), to: Number(found[2]) };
  }
  if (values.min !== undefined && !(Number(values.min) >= 0 && Number(values.min) <= 100)) throw new CliError(`--min is a percent from 0 to 100. Got "${values.min}".`);
  return {
    lines, min: values.min === undefined ? null : Number(values.min),
    plan: { max: whole('max', values.max, DEFAULTS.max), seed: whole('seed', values.seed, DEFAULTS.seed, 0), jobs: whole('jobs', values.jobs, DEFAULTS.jobs), timeoutSec: values.timeout === undefined ? null : whole('timeout', values.timeout, null, TIMEOUT.least, TIMEOUT.most) },
  };
}

// ---- Reading JavaScript well enough to leave strings, comments, regular expressions and template text alone. ----
const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
const KEYWORDS_BEFORE_VALUE = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'import', 'export', 'default', 'function', 'if', 'while', 'for', 'switch', 'with', 'var', 'let', 'const']);
const REGEX_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '=>', '==', '===', '!=', '!==', '&&', '||', '??', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&&=', '||=', '??=', '&=', '|=', '^=', '**', '**=', '<<', '>>', '>>>', '<<=', '>>=', '>>>=', '...']);
// The head of these takes a statement, and a statement can start with a regular expression, so a / after the ) that closes a head starts one.
const CONTROL_HEADS = new Set(['if', 'while', 'for', 'with']);
// Inside a ${} the tokens are not kept, so a / starts a regular expression after one of these characters. A + or a - is left out because of i++ / 2.
const REGEX_AFTER_CHARS = '(,=:[!&|?{;>';
const NUMBER = /0[xX][0-9a-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y;
const IDENT = /[\p{ID_Start}$_#][\p{ID_Continue}$\u200c\u200d]*/uy;
const SPACE = /\s/;

function skipString(source, at) {
  const quote = source[at];
  let j = at + 1;
  while (j < source.length && source[j] !== quote && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
  return Math.min(source[j] === quote ? j + 1 : j, source.length);
}
function skipBraces(source, at) {
  let depth = 0;
  let j = at;
  // The last character that is not white space, outside strings and comments: it tells a regular expression, which may hold a { or a backtick, from a division.
  let last = '';
  while (j < source.length) {
    const c = source[j];
    if (c === "'" || c === '"') { j = skipString(source, j); last = c; continue; }
    if (c === '`') { j = skipTemplate(source, j); last = c; continue; }
    if (c === '/' && source[j + 1] === '/') { while (j < source.length && source[j] !== '\n') j += 1; continue; }
    if (c === '/' && source[j + 1] === '*') { const end = source.indexOf('*/', j + 2); j = end === -1 ? source.length : end + 2; continue; }
    if (c === '/' && (last === '' || REGEX_AFTER_CHARS.includes(last))) {
      const end = skipRegex(source, j);
      if (end > j) { j = end; last = ')'; continue; }
    }
    if (c === '{') depth += 1;
    else if (c === '}') { depth -= 1; if (depth === 0) return j + 1; }
    if (!SPACE.test(c)) last = c;
    j += 1;
  }
  return source.length;
}
function skipTemplate(source, at) {
  let j = at + 1;
  while (j < source.length) {
    const c = source[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '`') return j + 1;
    if (c === '$' && source[j + 1] === '{') { j = skipBraces(source, j + 1); continue; }
    j += 1;
  }
  return source.length;
}
function skipRegex(source, at) {
  let inClass = false;
  for (let j = at + 1; j < source.length; j += 1) {
    const c = source[j];
    if (c === '\n') return at;
    if (c === '\\') { j += 1; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '/') { let end = j + 1; while (/[a-z]/i.test(source[end] ?? '')) end += 1; return end; }
  }
  return at;
}

// Tokens carry their offsets, so an edit is a replacement of one span. Comments and white space are not tokens. A template literal is one token whole,
// so what is inside a ${} is never edited.
export function tokenize(source) {
  const tokens = [];
  const push = (type, start, end) => tokens.push({ type, text: source.slice(start, end), start, end });
  // For each ( that is open: does it belong to if, while, for or with, and not to a call such as x.while(y)?
  const heads = [];
  const isHead = () => {
    let k = tokens.length - 2;
    if (tokens[k]?.text === 'await' && tokens[k - 1]?.text === 'for') k -= 1;
    return tokens[k]?.type === 'ident' && CONTROL_HEADS.has(tokens[k].text) && !(tokens[k - 1]?.type === 'punct' && (tokens[k - 1].text === '.' || tokens[k - 1].text === '?.'));
  };
  let i = source.startsWith('#!') ? source.indexOf('\n') : 0;
  if (i === -1) i = source.length;
  while (i < source.length) {
    const c = source[i];
    if (SPACE.test(c)) { i += 1; continue; }
    if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
    if (c === "'" || c === '"') { const end = skipString(source, i); push('string', i, end); i = end; continue; }
    if (c === '`') { const end = skipTemplate(source, i); push('template', i, end); i = end; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      NUMBER.lastIndex = i;
      const found = NUMBER.exec(source);
      if (found) { push('number', i, i + found[0].length); i += found[0].length; continue; }
    }
    IDENT.lastIndex = i;
    const word = IDENT.exec(source);
    if (word) { push('ident', i, i + word[0].length); i += word[0].length; continue; }
    if (c === '/') {
      const before = tokens[tokens.length - 1];
      const regexHere = !before || (before.type === 'punct' && (REGEX_AFTER.has(before.text) || before.head === true)) || (before.type === 'ident' && KEYWORDS_BEFORE_VALUE.has(before.text));
      const end = regexHere ? skipRegex(source, i) : i;
      if (end > i) { push('regex', i, end); i = end; continue; }
    }
    const long = PUNCT.find((punct) => source.startsWith(punct, i));
    const text = long ?? c;
    push('punct', i, i + text.length);
    if (text === '(') heads.push(isHead());
    else if (text === ')') tokens[tokens.length - 1].head = heads.pop() ?? false;
    i += text.length;
  }
  return tokens;
}

const lineStarts = (source) => { const starts = [0]; for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') starts.push(i + 1); return starts; };
const lineAt = (starts, offset) => { let low = 0; let high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= offset) low = mid; else high = mid - 1; } return low + 1; };

// The index of the token that closes the bracket opened at index, or -1.
function closer(tokens, index) {
  let depth = 0;
  for (let i = index; i < tokens.length; i += 1) {
    const text = tokens[i].type === 'punct' ? tokens[i].text : '';
    if (text === '(' || text === '[' || text === '{') depth += 1;
    else if (text === ')' || text === ']' || text === '}') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}
const opens = (token) => token?.type === 'punct' && (token.text === '(' || token.text === '[' || token.text === '{');
const closes = (token) => token?.type === 'punct' && (token.text === ')' || token.text === ']' || token.text === '}');

// The first parameter of the function a statement sits in, found by climbing out of blocks. null when it is not in a function or has no plain first name.
function firstParameter(tokens, index) {
  let depth = 0;
  for (let j = index - 1; j >= 0; j -= 1) {
    const token = tokens[j];
    if (closes(token) && token.text === '}') { depth += 1; continue; }
    if (!(opens(token) && token.text === '{')) continue;
    if (depth > 0) { depth -= 1; continue; }
    const before = tokens[j - 1];
    let listOpen = -1;
    if (before?.type === 'punct' && before.text === ')') {
      let nest = 0;
      for (let k = j - 1; k >= 0; k -= 1) {
        if (closes(tokens[k])) nest += 1;
        else if (opens(tokens[k])) { nest -= 1; if (nest === 0) { listOpen = k; break; } }
      }
      const head = tokens[listOpen - 1];
      if (listOpen === -1 || (head?.type === 'ident' && ['if', 'for', 'while', 'switch', 'catch', 'with'].includes(head.text))) continue;
      const first = tokens[listOpen + 1];
      return first?.type === 'ident' && !KEYWORDS_BEFORE_VALUE.has(first.text) ? first.text : null;
    }
    if (before?.type === 'punct' && before.text === '=>') {
      const params = tokens[j - 2];
      if (params?.type === 'ident') return params.text;
      if (params?.type === 'punct' && params.text === ')') {
        let nest = 0;
        for (let k = j - 2; k >= 0; k -= 1) {
          if (closes(tokens[k])) nest += 1;
          else if (opens(tokens[k])) { nest -= 1; if (nest === 0) { const first = tokens[k + 1]; return first?.type === 'ident' ? first.text : null; } }
        }
      }
      return null;
    }
  }
  return null;
}

const COMPARE = { '<': '<=', '<=': '<', '>': '>=', '>=': '>', '===': '!==', '!==': '===', '==': '!=', '!=': '==' };
const LOGIC = { '&&': '||', '||': '&&' };
const ARITHMETIC = { '+': '-', '-': '+', '*': '/', '/': '*', '%': '*' };
const WORDLIKE = /^[\w-]+$/;
const endsOperand = (token) => token && (['number', 'string', 'template', 'regex'].includes(token.type) || (token.type === 'ident' && !KEYWORDS_BEFORE_VALUE.has(token.text)) || (token.type === 'punct' && (token.text === ')' || token.text === ']')));
// Names in the order of their code units, which is what sort() does without a function, said out loud so that the order does not depend on a language.
export const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// A folder without the slashes at its end, by looking at the end only: a pattern for this takes time that grows with the square of the length of a long path.
const withoutSlashes = (folder) => {
  let end = folder.length;
  while (end > 0 && (folder[end - 1] === '/' || folder[end - 1] === '\\')) end -= 1;
  return folder.slice(0, end);
};
// One line of the code an edit changes, whole when it fits. A longer one is cut at a space, so no word is cut in half.
const clip = (text, size = 100) => {
  const one = String(text).replace(/\s+/g, ' ').trim();
  if (one.length <= size) return one;
  const cut = one.slice(0, size - 3);
  const lastSpace = cut.lastIndexOf(' ');
  const atSpace = lastSpace < 0 ? cut : cut.slice(0, lastSpace);
  return (atSpace.length >= size / 2 ? atSpace : cut) + '...';
};

// Every single edit the tool knows how to make, in the order they appear. Each is { op, start, end, to, line, col }: replace source[start, end) with to.
// The kinds, each a defect a person makes by hand:
//   compare   a boundary or a test turned over: < for <=, === for !==
//   logic     && for ||
//   arithmetic  + for -, * for /
//   boolean   true for false
//   number    a count off by one
//   condition an if or while that is always true or always false
//   operand   one test dropped from a chain of && or ||, such as the whole-number test of a payment
//   throw     a refusal deleted, or turned into quietly handing the first argument back
//   word      a word in quotes, such as a status, swapped for another word the same code uses
export function sitesOf(source, { file = '', from = 1, to = Infinity } = {}) {
  const tokens = tokenize(source);
  const starts = lineStarts(source);
  const sites = [];
  const add = (op, start, end, replacement) => {
    const line = lineAt(starts, start);
    if (line < from || line > to || source.slice(start, end) === replacement) return;
    sites.push({ file, op, start, end, from: source.slice(start, end), to: replacement, line, col: start - starts[line - 1] + 1 });
  };
  // The words one quoted word can be swapped for are the ones the edited code itself uses, such as its statuses, not names from elsewhere in the file.
  const inRegion = (token) => { const line = lineAt(starts, token.start); return line >= from && line <= to; };
  const words = [...new Set(tokens.filter((token) => token.type === 'string' && inRegion(token) && WORDLIKE.test(token.text.slice(1, -1))).map((token) => token.text.slice(1, -1)))];

  tokens.forEach((token, index) => {
    const before = tokens[index - 1];
    const after = tokens[index + 1];
    if (token.type === 'punct') {
      if (COMPARE[token.text]) add('compare', token.start, token.end, COMPARE[token.text]);
      else if (LOGIC[token.text]) add('logic', token.start, token.end, LOGIC[token.text]);
      else if (ARITHMETIC[token.text] && endsOperand(before) && after) add('arithmetic', token.start, token.end, ARITHMETIC[token.text]);
      return;
    }
    if (token.type === 'number') {
      if (/^\d+(?:\.\d+)?$/.test(token.text) && !(before?.type === 'punct' && before.text === '.')) add('number', token.start, token.end, token.text === '0' ? '1' : token.text === '1' ? '0' : String(Number(token.text) + 1));
      return;
    }
    if (token.type === 'string') {
      const content = token.text.slice(1, -1);
      const moduleName = before?.text === 'from' || before?.text === 'import' || (before?.text === '(' && ['require', 'import'].includes(tokens[index - 2]?.text));
      if (WORDLIKE.test(content) && !moduleName) for (const other of words.filter((word) => word !== content).slice(0, 6)) add('word', token.start, token.end, token.text[0] + other + token.text[0]);
      return;
    }
    if (token.type !== 'ident') return;
    if (token.text === 'true' || token.text === 'false') { add('boolean', token.start, token.end, token.text === 'true' ? 'false' : 'true'); return; }
    if ((token.text === 'if' || token.text === 'while') && after?.text === '(' && after.type === 'punct') {
      const close = closer(tokens, index + 1);
      if (close === -1 || close === index + 2) return;
      const inner = source.slice(after.end, tokens[close].start);
      for (const value of token.text === 'if' ? ['true', 'false'] : ['false']) if (inner.trim() !== value) add('condition', after.end, tokens[close].start, value);
      // One test dropped from a chain that uses one kind of operator at its top level.
      const joints = [];
      let depth = 0;
      for (let k = index + 2; k < close; k += 1) {
        const piece = tokens[k];
        if (opens(piece)) depth += 1;
        else if (closes(piece)) depth -= 1;
        else if (depth === 0 && piece.type === 'punct' && ['&&', '||', '??'].includes(piece.text)) joints.push(k);
      }
      if (joints.length && new Set(joints.map((k) => tokens[k].text)).size === 1 && tokens[joints[0]].text !== '??') {
        // Operand n runs from startOf(n) to endOf(n), in tokens. The first goes with the operator after it, every other with the operator before it.
        const startOf = (n) => (n === 0 ? index + 2 : joints[n - 1] + 1);
        const endOf = (n) => (n === joints.length ? close - 1 : joints[n] - 1);
        for (let n = 0; n <= joints.length; n += 1) {
          if (n === 0) add('operand', tokens[startOf(0)].start, tokens[startOf(1)].start, '');
          else add('operand', tokens[endOf(n - 1)].end, tokens[endOf(n)].end, '');
        }
      }
      return;
    }
    if (token.text === 'throw') {
      // The statement runs to its semicolon, or to the end of the block, or to the end of the line when it has no semicolon.
      let depth = 0;
      let end = -1;
      for (let k = index + 1; k < tokens.length; k += 1) {
        const piece = tokens[k];
        if (opens(piece)) depth += 1;
        else if (closes(piece)) { if (depth === 0) { end = tokens[k - 1].end; break; } depth -= 1; }
        else if (depth === 0 && piece.type === 'punct' && piece.text === ';') { end = piece.end; break; }
        else if (depth === 0 && source.slice(token.end, piece.start).includes('\n')) { end = tokens[k - 1].end; break; }
      }
      if (end === -1) end = tokens[tokens.length - 1].end;
      add('throw', token.start, end, ';');
      const param = firstParameter(tokens, index);
      if (param) add('throw', token.start, end, `return ${param};`);
    }
  });
  return sites;
}

export const apply = (source, site) => source.slice(0, site.start) + site.to + source.slice(site.end);

// What a reader sees: the kind, and the edit.
export function say(site) {
  const edit = site.to === '' ? `delete ${clip(site.from)}` : site.op === 'throw' ? (site.to === ';' ? `delete ${clip(site.from)}` : `${clip(site.from)} becomes ${site.to}`) : `${clip(site.from)} becomes ${clip(site.to)}`;
  return `${site.op}: ${edit}`;
}

// ---- Which defects to plant. ----
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A fixed sample: the same seed picks the same defects, so a number can be rerun. At most max of them, kept in the order they appear.
export function sample(sites, max, seed = DEFAULTS.seed) {
  if (sites.length <= max) return sites.slice();
  const random = mulberry32(seed);
  const order = sites.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  return order.slice(0, max).sort((a, b) => a - b).map((index) => sites[index]);
}

// The edits a person wrote for a language the tool does not read: [{ "file", "find", "replace", "why" }]. find must be in the file exactly once.
export function readEdits(root, row, editsFile) {
  const errors = [];
  let list;
  const shape = '[{"file": "src/pay.py", "find": "amount < 1", "replace": "amount < 0", "why": "the limit moved"}]';
  try { list = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), editsFile), 'utf8')); } catch (error) {
    // The words are ours. The parser's own message differs from one Node version to the next, and a system message holds a path that is not the one the person typed.
    const why = error.code === 'ENOENT' ? 'there is no such file'
      : error.code === 'EISDIR' ? 'it is a folder'
        : error.code === 'EACCES' ? 'this account may not read it'
          : error instanceof SyntaxError ? 'it is not JSON'
            : 'it cannot be read';
    return { errors: [`cannot read ${editsFile}: ${why}. The file holds a list of edits, such as ${shape}`] };
  }
  if (!Array.isArray(list) || !list.length) return { errors: [`${editsFile} must hold a list of edits, such as ${shape}`] };
  const covered = coveredFiles(root, row);
  const sites = [];
  list.forEach((edit, number) => {
    const at = `edit ${number + 1} of ${editsFile}`;
    const file = String(edit?.file ?? '').replace(/^\.\//, '');
    if (!covered.includes(file)) { errors.push(`${at}: ${file || '(no file)'} is not covered by ${row.id}, so a defect there is not this check's to catch`); return; }
    if (typeof edit.find !== 'string' || !edit.find || typeof edit.replace !== 'string') { errors.push(`${at}: find and replace must be text, and find cannot be empty`); return; }
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const first = source.indexOf(edit.find);
    if (first === -1) { errors.push(`${at}: the text to find is not in ${file}`); return; }
    if (source.indexOf(edit.find, first + 1) !== -1) { errors.push(`${at}: the text to find is in ${file} more than once. Make it longer so that it names one place`); return; }
    const line = source.slice(0, first).split('\n').length;
    sites.push({ file, op: 'edit', start: first, end: first + edit.find.length, from: edit.find, to: edit.replace, line, col: 1, why: typeof edit.why === 'string' ? edit.why : '' });
  });
  return errors.length ? { errors } : { errors, sites };
}

export function coveredFiles(root, row) {
  const files = [];
  for (const entry of splitCovers(row.covers)) walk(root, entry, files);
  return [...new Set(files)].sort(byName);
}

function chooseTargets(root, row, asked) {
  const covered = coveredFiles(root, row);
  if (asked.length) {
    const names = asked.map((file) => file.replace(/^\.\//, ''));
    const outside = names.filter((file) => !covered.includes(file));
    if (outside.length) return { errors: [`${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not covered by ${row.id}, so a defect there is not this check's to catch. 100x verify status shows what it covers`] };
    return { errors: [], files: names };
  }
  const files = covered.filter((file) => JS_FILE.test(file) && !TEST_FILE.test(file) && !file.startsWith('verify/'));
  if (!files.length) return { errors: [`${row.id} covers no JavaScript or TypeScript code outside tests and verify/, which are the files this command edits on its own. Name a covered file with --file, or write the edits yourself and pass them with --edits <file>`], reason: 'no-code' };
  return { errors: [], files };
}

// ---- Running the row's command on a copy. ----
function copyProject(root, dest) {
  const listed = runProgram('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let files = [];
  if (listed.status === 0) files = listed.stdout.split('\0').filter(Boolean);
  else for (const name of fs.readdirSync(root).sort()) if (!SKIP_DIRS.has(name)) walk(root, name, files);
  fs.mkdirSync(dest, { recursive: true });
  for (const file of new Set(files)) {
    const from = path.join(root, file);
    let stat;
    try { stat = fs.lstatSync(from); } catch { continue; }
    if (stat.isDirectory() || (stat.isFile() && stat.size > 50 * 1024 * 1024)) continue;
    fs.mkdirSync(path.dirname(path.join(dest, file)), { recursive: true });
    fs.cpSync(from, path.join(dest, file), { dereference: false, verbatimSymlinks: true });
  }
  const modules = path.join(root, 'node_modules');
  if (fs.existsSync(modules) && !fs.existsSync(path.join(dest, 'node_modules'))) fs.symlinkSync(modules, path.join(dest, 'node_modules'), 'junction');
}

// What the copy leaves out. It holds the files git lists (tracked, and untracked but not ignored), with node_modules linked. A check that reads a file
// that git ignores is red in the copy and green in the project, and "fix it first" would send a reader round in a circle, so a refusal names what is not there.
function leftOut(root) {
  const listed = runProgram('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (listed.status !== 0) return '';
  const names = listed.stdout.split('\0').filter((name) => name && name !== 'node_modules/');
  if (!names.length) return '';
  const many = names.length > 1;
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  return `\n  The copy holds the files git lists, with node_modules linked. ${many ? 'These are' : 'This is'} in the project and not in the copy, because git ignores ${many ? 'them' : 'it'}: ${shown}. A check that reads one of them is red in the copy and green in the project`;
}

const running = new Set();
function killTree(child) {
  try {
    if (process.platform === 'win32') runProgram('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
}

// The command runs as the shell's, in its own process group, so that a timeout stops what it started and not only the shell.
function runCommand(cwd, command, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, { shell: true, cwd, env: commandEnv(), detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let output = '';
    let timedOut = false;
    const take = (data) => { output += data; if (output.length > 8e6) output = output.slice(-4e6); };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    const done = (status) => { clearTimeout(timer); running.delete(child); resolve({ status, timedOut, output, seconds: (Date.now() - started) / 1000 }); };
    child.on('error', (error) => { output += String(error.message); done(127); });
    child.on('close', (status) => done(status));
  });
}

function syntaxProblem(file) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return result.status === 0 ? null : (result.stderr.split('\n').find((line) => /Error/.test(line)) ?? 'it does not parse').trim();
}

const realPath = (folder) => { try { return fs.realpathSync.native(folder); } catch { return folder; } };

// The places that the output of a failing run may name, each with the word that stands for it. The tool puts four of them in a check's way: the copy
// it runs in, the folder above the copy, whose name is random, the project that the copy links node_modules from, which a stack through a
// dependency names, and the system's temp folder, which a check may make its own files in. The fifth is the home folder. A place is written the way
// the system gives it, with forward slashes, and as a file address, which spells a space as %20 and keeps its scheme: file://<tmp>. A slash at the end
// of a place is not part of it. The longest is replaced first, so a folder inside another is still named by its own word. A folder that is only a
// root is left alone, and so is a home folder the system cannot name.
function machinePlaces(copy, root) {
  const tmp = os.tmpdir();
  const places = [[copy, '<project>'], [path.dirname(copy), '<tmp>']];
  places.push([path.resolve(root), '<project>'], [realPath(path.resolve(root)), '<project>']);
  places.push([realPath(tmp), '<tmp>'], [tmp, '<tmp>']);
  try { places.push([os.homedir(), '~']); } catch { /* no home folder, nothing to write as ~ */ }
  return places
    .map(([folder, word]) => [withoutSlashes(folder) || folder, word])
    .filter(([folder]) => path.isAbsolute(folder) && path.resolve(folder) !== path.parse(path.resolve(folder)).root)
    .flatMap(([folder, word]) => [[folder, word], [folder.replaceAll('\\', '/'), word], [pathToFileURL(folder).href.replace(/\/$/, ''), `file://${word}`]])
    .sort((a, b) => b[0].length - a[0].length);
}

// What makes a name go on past the end of a place: a letter, a digit, an underscore, a dash or a percent sign, or a dot and then one of the first three.
// /home/ci is not /home/ci2, /home/ci-old or /home/ci.d. A dot that ends a sentence, a comma, a bracket or a quote does not.
const NAME_GOES_ON = /[\p{L}\p{N}_%-]|\.[\p{L}\p{N}_]/uy;

// Writes a place as its word wherever the text names it, but not where its name goes on.
function writePlace(text, name, word) {
  let written = '';
  let from = 0;
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, from)) {
    NAME_GOES_ON.lastIndex = at + name.length;
    written += text.slice(from, at) + (NAME_GOES_ON.test(text) ? name : word);
    from = at + name.length;
  }
  return written + text.slice(from);
}

// The end of a failing run's output, which is where a failure is said. The copy's folder has a random name, so it is written as <project>: the same
// defect then gives the same text on every run, and none of the places above is kept in a file that goes into git. A check may still print what the
// tool did not put in its way, such as the name of the machine or the folder of the node binary, and that is kept as it is.
function tail(text, copy, root) {
  let output = String(text);
  for (const [name, word] of machinePlaces(copy, root)) output = writePlace(output, name, word);
  const kept = output.trim().split('\n').slice(-200).join('\n');
  return kept.length > OUTPUT_KEPT ? kept.slice(-OUTPUT_KEPT) : kept;
}

// How many seconds one planted defect may run. --timeout when it was given. Otherwise three times the unmodified run plus five seconds, from 10 to the most,
// which is what 100x verify --help promises. A limit that is too short counts a slow run as a caught defect, so the formula has a test of its own.
export const limitOf = (baselineSeconds, timeoutSec = null) => timeoutSec ?? Math.min(TIMEOUT.most, Math.max(10, Math.ceil(baselineSeconds * 3 + 5)));

// Plants the defects and counts. Returns { errors } when it will not measure, or the counts and every defect with what became of it.
// It never writes in the project: the copies live under the system's temp folder and are removed when it is done.
export async function measure(root, row, options = {}) {
  const { files: asked = [], lines = null, max = DEFAULTS.max, seed = DEFAULTS.seed, jobs = DEFAULTS.jobs, timeoutSec = null, editsFile = null, keep = false, onProgress = () => {}, onStart = () => {} } = options;
  if (row.kind === 'waived' || !String(row.command ?? '').trim()) return { errors: [`${row.id} has no command to run, so there is nothing to measure`] };
  let all;
  let targets;
  if (editsFile) {
    const edits = readEdits(root, row, editsFile);
    if (edits.errors.length) return { errors: edits.errors };
    all = edits.sites;
    targets = [...new Set(all.map((site) => site.file))];
  } else {
    const chosen = chooseTargets(root, row, asked);
    if (chosen.errors.length) return { errors: chosen.errors, reason: chosen.reason };
    targets = chosen.files;
    all = [];
    for (const file of targets) {
      const full = path.join(root, file);
      if (fs.statSync(full).size > BIGGEST_FILE) continue;
      all.push(...sitesOf(fs.readFileSync(full, 'utf8'), { file, from: lines?.from ?? 1, to: lines?.to ?? Infinity }));
    }
    if (!all.length) return { errors: [`no edit this command knows how to make was found in ${targets.join(', ')}${lines ? ` between lines ${lines.from} and ${lines.to}` : ''}. Check --lines, or write the edits yourself with --edits <file>`], reason: 'no-code' };
  }
  const planted = editsFile ? all.slice(0, 1000) : sample(all, max, seed);
  const sources = new Map(targets.map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]));

  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'verify-mutate-'));
  const cleanup = () => { for (const child of running) killTree(child); fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
  const interrupted = () => { cleanup(); process.exit(130); };
  // With --keep the copies stay, and every answer says where, a refusal too, since a reader cannot find a folder with a random name.
  const answer = (result) => (keep ? { ...result, kept: base } : result);
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    const copies = [];
    const workers = Math.max(1, Math.min(jobs, planted.length));
    for (let n = 0; n < workers; n += 1) { const copy = path.join(base, 'copy-' + n); copyProject(root, copy); copies.push(copy); }

    onStart({ command: row.command });
    const first = await runCommand(copies[0], row.command, (timeoutSec ?? TIMEOUT.most) * 1000);
    const baseline = verdictOf(row, { ...first, seconds: timeoutSec ?? TIMEOUT.most });
    if (!baseline.ok) return answer({ errors: [`the check is red on the code as it is (${baseline.note}), so there is nothing to measure against. Fix it first: 100x verify run ${row.id}. Its last lines:\n${tail(first.output, copies[0], root).split('\n').slice(-6).map((line) => '    ' + line).join('\n')}${leftOut(root)}`], reason: 'red' });
    const limit = limitOf(first.seconds, timeoutSec) * 1000;

    const queue = planted.map((site, index) => ({ site, index }));
    const results = new Array(planted.length);
    // A file that does not parse as it is, such as TypeScript with types, cannot be told from an edit that broke it. It is run, and not pre-checked.
    const parses = new Map(targets.map((file) => [file, SYNTAX_CHECKED.test(file) && syntaxProblem(path.join(copies[0], file)) === null]));
    let finished = 0;
    let alive = 0;
    const began = Date.now();
    const runOne = async (copy, { site, index }) => {
      const target = path.join(copy, site.file);
      const original = sources.get(site.file);
      const item = { index, file: site.file, line: site.line, col: site.col, op: site.op, from: site.from, to: site.to, label: site.why ? `edit: ${site.why}` : say(site), seconds: 0, status: 'survived', how: '', output: '' };
      try {
        fs.writeFileSync(target, apply(original, site));
        const problem = parses.get(site.file) ? syntaxProblem(target) : null;
        if (problem) { item.status = 'invalid'; item.how = problem; return item; }
        const ran = await runCommand(copy, row.command, limit);
        const verdict = verdictOf(row, { ...ran, seconds: limit / 1000 });
        item.seconds = ran.seconds;
        if (!verdict.ok) { item.status = 'killed'; item.how = verdict.note; item.timedOut = ran.timedOut; item.output = tail(ran.output, copy, root); item.exit = ran.status; }
        return item;
      } finally {
        fs.writeFileSync(target, original);
      }
    };
    await Promise.all(copies.map(async (copy) => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const item = await runOne(copy, job);
        results[job.index] = item;
        finished += 1;
        if (item.status === 'survived') alive += 1;
        onProgress({ done: finished, of: planted.length, alive, seconds: (Date.now() - began) / 1000 });
      }
    }));

    const count = (status) => results.filter((item) => item.status === status).length;
    const killed = count('killed');
    const survived = count('survived');
    const invalid = count('invalid');
    const timedOut = results.filter((item) => item.timedOut).length;
    return answer({
      errors: [], id: row.id, command: row.command, files: targets, lines, seed, max: editsFile ? null : max, edits: Boolean(editsFile),
      possible: all.length, planted: planted.length, killed, survived, invalid, timedOut,
      // A defect that only made the check run out of time counts as caught, as it does in other mutation tools, and is counted beside the score.
      // A floor (--min) is judged without those, so that hangs alone cannot meet it.
      score: killed + survived ? killed / (killed + survived) : null,
      scoreWithoutTimeouts: killed + survived ? (killed - timedOut) / (killed + survived) : null,
      baselineSeconds: first.seconds, results,
    });
  } finally {
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
    if (!keep) cleanup();
  }
}

// Whether a run scored under the floor that --min names. A run in which no defect reached the check has no score, so it misses no floor. A defect that only
// ran out of time does not count toward the floor, so a check cannot meet it by hanging.
// 29 of 50 is 58 percent, and 29 / 50 * 100 is 57.99999999999999. A score of k of n that is not a whole percent is at least 1 / n of a point from the
// nearest whole one, which is 0.0001 for ten thousand defects, so a margin of a billionth of a point lets a score that meets the floor meet it and nothing else.
export const underFloor = (result, min) => min !== null && result.score !== null && result.scoreWithoutTimeouts * 100 < min - 1e-9;

// ---- What is said and what is kept. ----
const percent = (value) => `${Math.round(value * 1000) / 10}%`;
const where = (item) => `${item.file}:${item.line}`;

// What a run says on stderr while it works: a line about every five seconds, and one at the end. A check that takes minutes would otherwise look hung.
export function progressWriter({ quiet = false, every = 5000, write = (text) => process.stderr.write(text) } = {}) {
  let said = Date.now();
  return ({ done, of, alive, seconds }) => {
    if (quiet) return;
    const now = Date.now();
    if (done !== of && now - said < every) return;
    said = now;
    write(`  ${done} of ${of} defects run, ${alive} alive, ${Math.round(seconds)} s\n`);
  };
}

// What to do with the survivors, said once at the end of a report. The exit code stays 0 without --min, because only a reader can tell a gap from an edit that changes nothing.
export const NEXT = 'next. Read each survivor: is it a gap in the check, or an edit that changes nothing? For a gap, add a case that fails with that defect in, then run this again. --min <percent> makes a lower score exit 1.';

export function summary(result) {
  const lines = [];
  lines.push(`planted ${result.planted}${result.possible > result.planted ? ` of ${result.possible} possible edits (sampled, seed ${result.seed}, at most ${result.max})` : result.edits ? ' edits from the list you wrote' : ' edits, every one this command can make here'}.`);
  lines.push(`killed    ${result.killed}${result.timedOut ? ` (${result.timedOut} by a timeout)` : ''}. The check failed on a planted defect.`);
  lines.push(`survived  ${result.survived}. The check passed with the defect in place.`);
  lines.push(`invalid   ${result.invalid}. The edit left code that does not parse, so it was not run.`);
  const ran = result.killed + result.survived;
  const slow = result.timedOut ? ` Without the ${result.timedOut} that only ran out of time: ${result.killed - result.timedOut} of ${ran}, ${percent(result.scoreWithoutTimeouts)}.` : '';
  lines.push(result.score === null ? 'score     none. No defect reached the check.' : `score     ${result.killed} of ${ran} caught of the defects that ran, ${percent(result.score)}.${slow}`);
  return lines;
}

export const LIMIT = [
  'What this cannot show. A survivor is a defect the check did not notice, or an edit that changes nothing a person could see (an equivalent defect). Only a reader can tell which.',
  'A count is about the defects planted and says nothing about the ones that were not.',
  'Edits are single and come from a fixed list, so a defect that needs two is not measured.',
  'The automatic edits read JavaScript and TypeScript. --edits takes a list of edits for any other language.',
].join('\n');

export function report(result, { replaced = null, title = `mutate ${result.id}`, limit = true, next = true } = {}) {
  const out = [title, `files ${result.files.join(', ')}${result.lines ? ` (lines ${result.lines.from} to ${result.lines.to})` : ''}`, ...summary(result)];
  const survivors = result.results.filter((item) => item.status === 'survived');
  if (survivors.length) {
    out.push('', 'survivors. Each is a defect the check did not notice.');
    for (const item of survivors) out.push(`  ${where(item)}  ${item.label}`);
    if (next) out.push('', NEXT);
  }
  const invalid = result.results.filter((item) => item.status === 'invalid');
  if (invalid.length) {
    out.push('', 'invalid, not run:');
    for (const item of invalid.slice(0, 10)) out.push(`  ${where(item)}  ${item.label}. ${item.how}`);
    if (invalid.length > 10) out.push(`  and ${invalid.length - 10} more`);
  }
  if (replaced) out.push('', replaced);
  if (result.kept) out.push('', `The copies are kept in ${result.kept}. Delete that folder when you are done with it.`);
  if (limit) out.push('', LIMIT);
  return out.join('\n');
}

// Writes what the run found into the project: the full report, the first caught defect as the failing run of the row, and one line of history.
// The ledger row itself is not changed. Whether the property holds is for run and sync to say.
export function record(root, row, result, { replaceRed = false, sharedWith = null, now = new Date() } = {}) {
  const written = [];
  let redNote;
  let kept = false;
  const file = mutationFile(root, row.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const every = result.results.map((item) => `  ${item.status.padEnd(8)}  ${where(item)}  ${item.label}${item.status === 'killed' ? `. ${item.how}` : item.status === 'invalid' ? `. ${item.how}` : ''}`);
  // Rows with the same command and the same covered code are one run. The first keeps the report, and each of the others says where it is.
  const full = (sharedWith
    ? [`$ ${row.command}`, `mutate ${row.id}`, `measured together with ${sharedWith}, which has the same command and covers the same code. The full report is in ${path.relative(root, mutationFile(root, sharedWith)).split(path.sep).join('/')}.`, ...summary(result), '', LIMIT]
    : [`$ ${row.command}`, report(result), '', 'every defect', ...every]).join('\n') + '\n';
  fs.writeFileSync(file, full);
  written.push(path.relative(root, file).split(path.sep).join('/'));

  // The failing run to keep is the first defect the check caught by failing, not by running out of time, and that left something to read.
  const proof = result.results.find((item) => item.status === 'killed' && !item.timedOut && item.output.trim());
  if (proof) {
    const target = row.red && !path.isAbsolute(row.red) && !row.red.split('/').includes('..') ? path.join(root, row.red) : redFile(root, row.id);
    const old = fs.existsSync(target) ? readRedRun(fs.readFileSync(target, 'utf8')) : null;
    const name = path.relative(root, target).split(path.sep).join('/');
    if (old && old.by === 'hand' && !replaceRed) { kept = true; redNote = `${name} holds a failing run typed by hand and was kept. Add --replace-red to replace it with the first defect this run caught.`; }
    else {
      const defect = `${where(proof)} ${proof.label}`;
      const body = `FAIL  ${row.id}. a planted defect made the check fail at ${where(proof)}: ${proof.label} (${proof.how})\n${proof.output}\n`;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, redRun({ command: row.command, defect, exit: proof.exit ?? '', body }));
      written.push(name);
      redNote = `${name} now holds the first defect caught, made by this command for this command, with a digest of its output.`;
    }
  } else redNote = 'no killed defect printed a failure the run could keep, so verify/red was not written.';
  const note = `killed ${result.killed}${result.timedOut ? ` (${result.timedOut} by a timeout)` : ''}, survived ${result.survived}, invalid ${result.invalid}. ${result.planted} planted${result.possible > result.planted ? ` of ${result.possible} possible, seed ${result.seed}` : ''}. Report in ${written[0]}`;
  appendHistory(root, { id: row.id, event: 'mutate', commit: headShort(root), hash: hashCovers(root, splitCovers(row.covers)).hash, note, result: result.score === null ? 'none ran' : `killed ${result.killed} of ${result.killed + result.survived}` }, now);
  return { written, redNote, kept };
}
