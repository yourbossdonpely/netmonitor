import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { apply, limitOf, measure, progressWriter, readEdits, readOptions, report, sample, say, sitesOf, tokenize, underFloor } from '../lib/mutate.mjs';
import { bodyDigest, checkLedger, readLedger, readRedRun, redProof, redRun, verdictOf } from '../lib/verify.mjs';
import { BIN, cli, ROOT, sandbox, symlink, write } from './helpers.mjs';
import { CHECK, RED_BY_HAND, toy, tree } from './fixtures/toy-pay.mjs';

// 100x verify mutate: plant one small defect at a time in a copy of what a row covers, run the row's command, and count what the check noticed.
const lines = (text, pattern) => text.split('\n').filter((line) => pattern.test(line));

test('the tokenizer leaves strings, comments, regular expressions and template text alone', () => {
  const source = [
    '// a < b && c',
    "const re = /a\\/[/]<b/g; const s = 'x < y'; const t = `${ a < b ? '>' : \"<\" } and < here`;",
    "/* if (x) throw new Error('no'); */",
    'const ok = a < b;',
    '',
  ].join('\n');
  const kinds = tokenize(source).map((token) => token.type + ':' + token.text);
  assert.ok(kinds.includes('regex:/a\\/[/]<b/g'), 'a slash inside a character class does not end the regular expression');
  assert.ok(kinds.includes("string:'x < y'"));
  assert.ok(kinds.some((kind) => kind.startsWith('template:`${ a < b')), 'a template is one token, so nothing inside its ${} is edited');
  assert.ok(!kinds.some((kind) => /throw/.test(kind)), 'comments are not tokens');
  assert.deepEqual(sitesOf(source).map(say), ['compare: < becomes <='], 'only the comparison of real code is a place to edit');
});

test('the tokenizer leaves a regular expression alone after the head of an if, while, for or with and after every operator, and a template whole around a ${} that holds a brace, a backtick, a string or a comment, and ends on code that is cut short', () => {
  const pattern = '/a>b===true/';
  const parts = (source) => tokenize(source).map((token) => token.type + ':' + token.text);
  const operators = ['=', '==', '===', '!=', '!==', '&&', '||', '??', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&&=', '||=', '??=', '&=', '|=', '^=', '**', '**=', '<<', '>>', '>>>', '<<=', '>>=', '>>>=', '+', '-', '*', '%', '<', '>', '&', '|', '^', '?', ':', '=>', ','];
  const words = ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'];
  const leads = [
    'if (s) ', 'while (s) ', 'for (const m of s) ', 'for await (const m of s) ', 'with (s) ', 'if (f(a.b)) ', 'while (a.b(c)) ', 'if (s) {} ',
    'k = f(', 'k = [', 'k = [...', 'k = !', 'k = ~', 'k = {a: ', 's; ', '{ ',
    ...operators.map((operator) => `k = s ${operator} `),
    ...words.map((word) => `${word} `),
  ];
  for (const lead of leads) {
    const found = parts(`${lead}${pattern}.x;\n`);
    assert.ok(found.includes(`regex:${pattern}`), `${lead.trim()} starts a regular expression: ${found.join(' ')}`);
  }
  // A second slash later on the line is what turns a division that is read as a pattern into a pattern.
  for (const code of ['x.while(s) / 2 > a / 3;', 'x?.if(s) / 2 > a / 3;', 'f(s) / 2 > a / 3;', 'for (;;) k = s / 2 > a / 3;', '(s) / 2 > a / 3;', 'k = s[0] / 2 > a / 3;', 'k = s++ / 2 > a / 3;', 'k = s-- / 2 > a / 3;', 'k = a / 2 > b / 3;', 'k = 4 / 2 > b / 3;', "k = 's' / 2 > b / 3;", 'k = `t` / 2 > b / 3;', 'k = this / 2 > b / 3;', 'if (s) k = a / 2 > b / 3;']) {
    assert.ok(!parts(code).some((found) => found.startsWith('regex:')), `${code}: a / after a call, an index, a count, a name, a number or a string is a division`);
    assert.ok(sitesOf(code).map(say).includes('compare: > becomes >='), `${code}: and the code after it is still code`);
  }

  const tail = 'const tail = alpha > beta;\n';
  const templates = [
    'k = `x ${/{/.test(s) + `y`} z`;',
    'k = `x ${/}/.test(s) + `y`} z`;',
    'k = `x ${s.replace(/`/g, "") + `y`} z`;',
    'k = `x ${s.map((m) => /{/.test(m)) + `y`} z`;',
    'k = `x ${`y ${/{/.test(s)}` + `z`} w`;',
    'k = `x ${i++ / 2} y`; w = j / 3;',
    "k = `x ${'}' + `y`} z`;",
    'k = `x ${"}" + `y`} z`;',
    "k = `x ${'`' + `y`} z`;",
    'k = `x ${f(/* } */ `y`)} z`;',
    'k = `x ${f(/* ` */ `y`)} z`;',
    'k = `x ${f(1) // }\n + `y`} z`;',
    'k = `x ${f(1) // `\n + `y`} z`;',
    'k = `x ${a /**/ + `y`} z`;',
    'k = `x ${a /**/} y`;',
    'k = `x ${a /* c */} y`;',
    'k = `x ${a*/* } */b + `y`} z`;',
    'k = `x ${f(() => { return 1; }, `y`)} z`;',
    'k = `a \\` b`;',
    'k = `a \\${ b`;',
    // The last two are lines of lib/gallery.mjs and of vendor/unslop-text/scripts/lib/report.mjs that the tokenizer read wrongly: it took the rest of the file for template text, or the HTML of a template for code.
    "k = `<p>${esc(next).replace(/`([^`]+)`/g, '<code>$1</code>')}</p>`;",
    "k = `'${path.replace(/'/g, `'\\\\''`)}'`;",
  ];
  for (const source of templates) {
    const text = `${source}\n${tail}`;
    const made = tokenize(text).filter((token) => token.type === 'template').map((token) => token.text);
    assert.deepEqual(made, [source.slice(source.indexOf('`'), source.lastIndexOf('`') + 1)], `${source} is one template`);
    assert.deepEqual(sitesOf(text).filter((site) => site.line === source.split('\n').length + 1).map(say), ['compare: > becomes >='], `${source}: the line after it is still code`);
  }
  assert.deepEqual(tokenize('k = `a $` + `b`;').filter((token) => token.type === 'template').map((token) => token.text), ['`a $`', '`b`'], 'a $ with no { after it is text');

  assert.deepEqual(parts("k = '\\'' + \"\\\"\" > b;"), ['ident:k', 'punct:=', "string:'\\''", 'punct:+', 'string:"\\""', 'punct:>', 'ident:b', 'punct:;'], 'a string that ends in an escaped quote');
  assert.deepEqual(parts('k = a /**/> .5;'), ['ident:k', 'punct:=', 'ident:a', 'punct:>', 'number:.5', 'punct:;'], 'an empty comment is no token, and .5 is one number');

  // Code that is cut short must end the loop. A loop that does not end cannot be seen from inside the process, so it is run in another one that is stopped after a while.
  const cut = ["k = 'abc", 'k = "abc', 'k = /abc', 'k = `abc', 'k = `${ /abc', 'k = `${ a /* }', "k = `${ 'abc"];
  const ended = spawnSync(process.execPath, ['--input-type=module', '-e', `import { tokenize } from './lib/mutate.mjs'; for (const source of ${JSON.stringify(cut)}) console.log(tokenize(source).map((token) => token.type).join(' '));`], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
  assert.equal(ended.status, 0, 'it ended: ' + ended.signal + ended.stderr);
  assert.deepEqual(ended.stdout.trim().split('\n'), ['ident punct string', 'ident punct string', 'ident punct punct ident', 'ident punct template', 'ident punct template', 'ident punct template', 'ident punct template']);
});

test('every kind of edit is a defect a person makes by hand, and what is not code is not edited', () => {
  const source = [
    "import fs from 'node:fs';",
    'export function f(state, amount) {',
    "  if (state.status !== 'open' && !Number.isInteger(amount)) throw new Error('bad');",
    '  const x = -amount + 2 - state.n * 3 / 2 % 5;',
    '  while (x < 10) { x = x + 1; }',
    "  return state.status === 'open' ? 'paid' : 'open';",
    '}',
    "const g = (s, n) => { if (n) throw new TypeError('x'); };",
    '',
  ].join('\n');
  const said = sitesOf(source, { file: 'f.mjs' }).map(say);
  for (const expected of [
    "condition: state.status !== 'open' && !Number.isInteger(amount) becomes true",
    "condition: state.status !== 'open' && !Number.isInteger(amount) becomes false",
    "operand: delete state.status !== 'open' &&",
    'operand: delete && !Number.isInteger(amount)',
    'compare: !== becomes ===',
    'logic: && becomes ||',
    "throw: delete throw new Error('bad');",
    "throw: throw new Error('bad'); becomes return state;",
    'arithmetic: + becomes -',
    'arithmetic: - becomes +',
    'arithmetic: * becomes /',
    'arithmetic: / becomes *',
    'arithmetic: % becomes *',
    'number: 2 becomes 3',
    'number: 10 becomes 11',
    'number: 1 becomes 0',
    'compare: < becomes <=',
    'condition: x < 10 becomes false',
    'compare: === becomes !==',
    "word: 'open' becomes 'paid'",
    "word: 'paid' becomes 'open'",
    'throw: throw new TypeError(\'x\'); becomes return s;',
  ]) assert.ok(said.includes(expected), `${expected}\n${said.join('\n')}`);
  assert.equal(said.filter((edit) => edit === 'arithmetic: - becomes +').length, 1, 'the minus sign before a value is not a subtraction, the one between 2 and state.n is');
  assert.ok(!said.some((edit) => edit.includes('node:fs')), 'the name of a module is not swapped for a word');

  const region = sitesOf(source, { file: 'f.mjs', from: 6, to: 6 }).map(say);
  assert.deepEqual(region, ['compare: === becomes !==', "word: 'open' becomes 'paid'", "word: 'paid' becomes 'open'", "word: 'open' becomes 'paid'"], 'words to swap come from the lines being edited, not from the whole file');
  const where = sitesOf(source, { from: 4, to: 4 });
  assert.ok(where.length > 0 && where.every((site) => site.line === 4));
});

test('edits are found at the edges of the language: in quotes of both kinds, booleans, numbers of every spelling, indexes, and the first parameter of every kind of function', () => {
  const said = (source, options) => sitesOf(source, options).map(say);
  assert.deepEqual(said('const a = true;\nconst b = false;\nconst z = 0;\nconst h = 0x1f + 1e3 + 10n + 1_000 + 2.5;\n').filter((edit) => !edit.startsWith('arithmetic')), ['boolean: true becomes false', 'boolean: false becomes true', 'number: 0 becomes 1', 'number: 2.5 becomes 3.5'], 'a number that is not plain decimal digits is left alone');
  assert.deepEqual(sitesOf('const a = true;\nconst z = 0;\n').map((site) => [site.line, site.col]), [[1, 11], [2, 11]], 'a place is a line and a column, counting from 1');
  assert.deepEqual(said('const q = "a < b";\nconst r = x < y;\n'), ['compare: < becomes <='], 'the text in double quotes is a string, as the text in single quotes is');
  assert.ok(tokenize('const q = "a < b";').some((token) => token.type === 'string' && token.text === '"a < b"'));
  assert.deepEqual(said('if (list[i] > 0 && other[j + 1] > 0) { run(); }\n').filter((edit) => /^(condition|operand)/.test(edit)), [
    'condition: list[i] > 0 && other[j + 1] > 0 becomes true',
    'condition: list[i] > 0 && other[j + 1] > 0 becomes false',
    'operand: delete list[i] > 0 &&',
    'operand: delete && other[j + 1] > 0',
  ], 'a bracket is closed by its own kind, so the whole test of the if is the thing that is replaced');

  // A throw runs to its semicolon, and not to the end of the block. Without a semicolon and without a next line it runs to the end of the text.
  assert.deepEqual(said("function f(state) {\n  if (a) { throw new Error('x'); log(); }\n}\n").filter((edit) => edit.startsWith('throw')), ["throw: delete throw new Error('x');", "throw: throw new Error('x'); becomes return state;"]);
  assert.deepEqual(said("function f(state) {\n  throw new Error('x')"), ["throw: delete throw new Error('x')", "throw: throw new Error('x') becomes return state;"]);

  // The refusal that is turned into handing a parameter back gives the first parameter of the function that holds it, found by leaving every block that is not one.
  const holder = [
    'function f(state) {',
    '  if (flag) { throw new Error("i"); }',
    '  for (const item of list) { throw new Error("a"); }',
    '  while (count) { throw new Error("b"); }',
    '  switch (kind) { default: throw new Error("c"); }',
    '  try { run(); } catch (error) { throw new Error("d"); }',
    '  try { throw new Error("e"); } finally { done(); }',
    '  with (scope) { throw new Error("f"); }',
    '}',
    'function g({ a, b }) { throw new Error("g"); }',
    'const h = (p, q) => { throw new Error("h"); };',
    'const k = value => { throw new Error("k"); };',
    'const l = async ({ z }) => { throw new Error("l"); };',
    // A block of a case, and a block on its own, come after a colon and a semicolon. Neither one is the body of a function, so the climb goes on.
    'function m(second) {',
    '  switch (kind) { case 1: { throw new Error("m"); } }',
    '  ; { throw new Error("n"); }',
    '}',
    '',
  ].join('\n');
  const returned = new Map(sitesOf(holder).filter((site) => site.op === 'throw' && site.to !== ';').map((site) => [/Error\("(\w)"\)/.exec(site.from)[1], site.to]));
  assert.deepEqual([...returned], [['i', 'return state;'], ['a', 'return state;'], ['b', 'return state;'], ['c', 'return state;'], ['d', 'return state;'], ['e', 'return state;'], ['f', 'return state;'], ['h', 'return p;'], ['k', 'return value;'], ['m', 'return second;'], ['n', 'return second;']], 'a function whose first parameter is not a plain name (g, l) has nothing to hand back');
  assert.equal(sitesOf(holder).filter((site) => site.op === 'throw' && site.to === ';').length, 13, 'and its refusal can still be deleted');
});

test('a comment that never ends inside a ${} of a template does not stop the tokenizer, and a comment inside it that holds a brace does not close it', () => {
  assert.deepEqual(tokenize('const t = `${ f(/* } */ 1) } tail`; const u = a < b;').map((token) => token.type + ':' + token.text), ['ident:const', 'ident:t', 'punct:=', 'template:`${ f(/* } */ 1) } tail`', 'punct:;', 'ident:const', 'ident:u', 'punct:=', 'ident:a', 'punct:<', 'ident:b', 'punct:;']);
  assert.equal(tokenize('const t = `${ f(1) // }\n } tail`;').filter((token) => token.type === 'template').length, 1, 'a line comment inside the braces holds a brace that does not count');
  // A star or a slash inside the braces is arithmetic when no comment starts there, and the template still ends where it ends.
  assert.deepEqual(tokenize('const t = `${a * b} and ${c / d}`; const u = 1;').map((token) => token.type + ':' + token.text), ['ident:const', 'ident:t', 'punct:=', 'template:`${a * b} and ${c / d}`', 'punct:;', 'ident:const', 'ident:u', 'punct:=', 'number:1', 'punct:;']);
  // A loop that does not end cannot be seen from inside the process, so it is run in another one that is stopped after a while.
  const ends = spawnSync(process.execPath, ['--input-type=module', '-e', "import { tokenize } from './lib/mutate.mjs'; console.log(tokenize('const t = `${ a // }').length);"], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
  assert.equal(ends.status, 0, 'it ended: ' + ends.signal + ends.stderr);
  assert.equal(ends.stdout.trim(), '4');
});

test('a line of code that an edit changes is shown whole up to 100 characters, and a longer one is cut at a space, never inside a word', () => {
  const message = 'the payment is more than what is still owed on this order, so the order cannot take it and nothing is changed';
  const inFunction = (statement) => `function pay(state) {\n  ${statement}\n}\n`;
  const sites = sitesOf(inFunction(`throw new Error('${message}');`)).filter((one) => one.op === 'throw');
  const deleted = say(sites.find((one) => one.to === ';'));
  const clipped = deleted.replace(/^throw: delete /, '').replace(/\.\.\.$/, '');
  const full = `throw new Error('${message}');`;
  assert.ok(deleted.endsWith('...'), deleted);
  assert.ok(full.startsWith(clipped) && /\s/.test(full[clipped.length]), 'it stops where a space was, and not inside a word: ' + deleted);
  assert.ok(clipped.length >= 50 && clipped.length <= 97, 'about a hundred characters of the code are shown, not forty: ' + clipped.length);
  assert.match(say(sites.find((one) => one.to !== ';')), /\.\.\. becomes return state;$/, 'the end of the edit is still said when the front is cut');
  const short = sitesOf(inFunction("throw new Error('the order is not open');")).filter((one) => one.op === 'throw' && one.to === ';');
  assert.equal(say(short[0]), "throw: delete throw new Error('the order is not open');", 'a line of 41 characters is shown whole');
});

test('a report with no survivor has no next step to give, and one that holds several runs says it once at the end', () => {
  const clean = { id: 'order', files: ['lib/pay.mjs'], lines: null, seed: 1, max: 300, edits: false, possible: 1, planted: 1, killed: 1, survived: 0, invalid: 0, timedOut: 0, score: 1, results: [{ status: 'killed', file: 'lib/pay.mjs', line: 3, label: 'compare: < becomes <=' }] };
  const text = report(clean);
  assert.doesNotMatch(text, /^next\. /m);
  assert.match(text, /^score {5}1 of 1 caught of the defects that ran, 100%\.$/m);
  const alive = { ...clean, killed: 0, survived: 1, score: 0, results: [{ status: 'survived', file: 'lib/pay.mjs', line: 3, label: 'compare: < becomes <=' }] };
  assert.match(report(alive), /^next\. Read each survivor/m);
  assert.doesNotMatch(report(alive, { next: false }), /^next\. /m, 'a report that holds several runs says it once at the end instead');

  // What did not parse is listed, ten at most, and what the tool replaced is said.
  const broken = (count) => ({ ...clean, invalid: count, results: [...clean.results, ...Array.from({ length: count }, (_, number) => ({ status: 'invalid', file: 'lib/pay.mjs', line: 10 + number, label: `compare: edit ${number}`, how: 'SyntaxError: unexpected token' }))] });
  const listed = report(broken(12));
  assert.match(listed, /^invalid, not run:$/m);
  assert.equal(lines(listed, /^ {2}lib\/pay\.mjs:\d+ {2}compare: edit \d+\. SyntaxError: unexpected token$/).length, 10, 'ten are listed');
  assert.match(listed, /^ {2}and 2 more$/m);
  assert.doesNotMatch(report(broken(10)), /and \d+ more/, 'ten are not too many');
  assert.match(report(broken(11)), /^ {2}and 1 more$/m, 'eleven are');
  assert.doesNotMatch(report(clean), /invalid, not run/, 'nothing is said of what did not parse when all of it did');
  assert.match(report(clean, { replaced: 'verify/red/order.txt now holds the first defect caught.' }), /\n\nverify\/red\/order\.txt now holds the first defect caught\./);
  assert.doesNotMatch(report(clean), /now holds/);
  assert.doesNotMatch(report(clean), /\n\n\n/, 'the parts of a report are one blank line apart, and a part that is not there leaves no gap');
  // A defect that only ran out of time counts as caught, as it does elsewhere, and the score says what it would be without it.
  const slow = { ...clean, planted: 4, killed: 3, survived: 1, timedOut: 2, score: 0.75, scoreWithoutTimeouts: 0.25 };
  assert.match(report(slow), /^score {5}3 of 4 caught of the defects that ran, 75%\. Without the 2 that only ran out of time: 1 of 4, 25%\.$/m);
  assert.match(report(slow), /^killed {4}3 \(2 by a timeout\)\. The check failed on a planted defect\.$/m);
  assert.doesNotMatch(report(clean), /Without the/, 'a run that had no timeout says nothing of them');
  // The copies a --keep run leaves are named in the report, and a report without them names none.
  assert.match(report({ ...clean, kept: '/tmp/verify-mutate-abc' }), /\n\nThe copies are kept in \/tmp\/verify-mutate-abc\. Delete that folder when you are done with it\.\n\n/);
  assert.doesNotMatch(report(clean), /kept in/);
  assert.match(report(clean), /^What this cannot show\./m, 'the limit of a measure is part of the report');
  assert.doesNotMatch(report(clean, { limit: false }), /What this cannot show/, 'and a report that holds several says it once');
});

test('the progress line says how many defects ran and how many are alive, about every five seconds and once at the end, and not at all for --json', () => {
  const said = [];
  const quiet = [];
  const every = progressWriter({ every: 0, write: (text) => said.push(text) });
  every({ done: 1, of: 3, alive: 0, seconds: 0.4 });
  every({ done: 3, of: 3, alive: 2, seconds: 12.6 });
  assert.deepEqual(said, ['  1 of 3 defects run, 0 alive, 0 s\n', '  3 of 3 defects run, 2 alive, 13 s\n']);
  const slow = progressWriter({ every: 1e9, write: (text) => quiet.push(text) });
  slow({ done: 1, of: 3, alive: 0, seconds: 0.4 });
  slow({ done: 2, of: 3, alive: 1, seconds: 0.8 });
  assert.deepEqual(quiet, [], 'inside the interval nothing is said');
  slow({ done: 3, of: 3, alive: 1, seconds: 1.2 });
  assert.deepEqual(quiet, ['  3 of 3 defects run, 1 alive, 1 s\n'], 'the last line is always said');
  const none = [];
  progressWriter({ quiet: true, every: 0, write: (text) => none.push(text) })({ done: 3, of: 3, alive: 0, seconds: 1 });
  assert.deepEqual(none, []);
});

test('apply replaces one span, and sample picks the same defects for the same seed, in the order they appear', () => {
  const source = "if (a < b) return 'open';\n";
  const [site] = sitesOf(source).filter((one) => one.op === 'compare');
  assert.equal(apply(source, site), "if (a <= b) return 'open';\n");
  assert.equal(source, "if (a < b) return 'open';\n", 'the source is not changed');

  const many = Array.from({ length: 40 }, (_, index) => ({ index }));
  assert.equal(sample(many, 100).length, 40, 'all of them when there are not more than the limit');
  const first = sample(many, 7, 1).map((one) => one.index);
  assert.deepEqual(first, sample(many, 7, 1).map((one) => one.index), 'the same seed, the same defects');
  assert.equal(first.length, 7);
  assert.deepEqual(first, [...first].sort((a, b) => a - b), 'kept in the order they appear');
  assert.notDeepEqual(first, sample(many, 7, 2).map((one) => one.index), 'another seed, other defects');
  // The seed is a promise made to a person who reruns a number later, so the picks are the same on every machine and in every version of the tool.
  const twenty = Array.from({ length: 20 }, (_, index) => index);
  assert.deepEqual(sample(twenty, 5, 1), [3, 6, 11, 13, 18]);
  assert.deepEqual(sample(twenty, 5, 2), [0, 2, 8, 12, 13]);
  assert.deepEqual(sample(twenty, 5), sample(twenty, 5, 1), 'seed 1 is the one used when none is given');
  assert.deepEqual(sample(twenty, 5, 0), [1, 3, 10, 11, 12], 'and 0 is a seed like the others');
});

test('a list of edits written by hand is read with a sentence for each fault in it', () => {
  const { box, verify } = toy();
  write(path.join(box.project, 'rules', 'limit.txt'), 'limit=3\nlimit=3 again\n');
  verify('amend', 'pay-rules', '--evidence', 'the rule file is part of what the row covers', '--covers', 'lib/pay.mjs,verify/pay.check.mjs,rules');
  const row = readLedger(box.project)[0];
  const asks = (list) => {
    const file = path.join(box.dir, 'edits.json');
    fs.writeFileSync(file, typeof list === 'string' ? list : JSON.stringify(list));
    return readEdits(box.project, row, file);
  };
  const good = asks([{ file: 'lib/pay.mjs', find: 'amount < 1', replace: 'amount < 0', why: 'the limit moved' }]);
  assert.deepEqual(good.errors, []);
  assert.deepEqual([good.sites[0].line, good.sites[0].why], [3, 'the limit moved']);
  assert.match(asks('not json').errors[0], /^cannot read .*edits\.json: it is not JSON\. The file holds a list of edits, such as \[\{"file"/);
  assert.doesNotMatch(asks('[{"file": }]').errors[0], /Unexpected|SyntaxError|valid JSON|position/, 'the words are the tool\'s, and not the parser\'s, which change with the version of Node');
  assert.match(readEdits(box.project, row, path.join(box.dir, 'no-such-edits.json')).errors[0], /no-such-edits\.json: there is no such file\. The file holds/);
  assert.match(readEdits(box.project, row, box.dir).errors[0], /: it is a folder\. The file holds/);
  assert.match(asks([]).errors[0], /must hold a list of edits, such as \[\{"file"/);
  assert.match(asks([{ file: 'README.md', find: 'a', replace: 'b' }]).errors[0], /edit 1 of .*edits\.json: README\.md is not covered by pay-rules/);
  assert.match(asks([{ file: 'lib/pay.mjs', find: 'no such text', replace: 'b' }]).errors[0], /the text to find is not in lib\/pay\.mjs/);
  assert.match(asks([{ file: 'rules/limit.txt', find: 'limit=3', replace: 'limit=4' }]).errors[0], /is in rules\/limit\.txt more than once\. Make it longer so that it names one place/);
  assert.match(asks([{ file: 'lib/pay.mjs', find: '', replace: 'b' }]).errors[0], /find and replace must be text, and find cannot be empty/);
  assert.match(asks([{ file: 'lib/pay.mjs', find: 'amount < 1' }]).errors[0], /find and replace must be text, and find cannot be empty/, 'a replacement is needed too: leaving it out is not an empty one');
  assert.match(asks('"abc"').errors[0], /must hold a list of edits, such as \[\{"file"/, 'text that is JSON is still not a list');
  assert.match(asks('{"length": 1}').errors[0], /must hold a list of edits/, 'and neither is an object that says it has a length');
  assert.deepEqual([good.sites[0].op, good.sites[0].from, good.sites[0].to], ['edit', 'amount < 1', 'amount < 0']);
  assert.equal(good.sites[0].end - good.sites[0].start, 'amount < 1'.length, 'the edit takes the span of the text it finds');
  assert.equal(good.sites[0].start, fs.readFileSync(path.join(box.project, 'lib', 'pay.mjs'), 'utf8').indexOf('amount < 1'));
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const locked = path.join(box.dir, 'locked-edits.json');
    fs.writeFileSync(locked, '[]');
    fs.chmodSync(locked, 0o000);
    assert.match(readEdits(box.project, row, locked).errors[0], /locked-edits\.json: this account may not read it\. The file holds/);
    fs.chmodSync(locked, 0o600);
  }
  box.cleanup();
});

test('readOptions takes the least value of each number, refuses one below it with the name of the option, and a percent from 0 to 100', () => {
  assert.deepEqual(readOptions({}).plan, { max: 300, seed: 1, jobs: 1, timeoutSec: null }, 'what a call without options plants and how');
  assert.deepEqual(readOptions({ max: '1', seed: '0', jobs: '1', timeout: '1' }).plan, { max: 1, seed: 0, jobs: 1, timeoutSec: 1 }, 'the least value is allowed: seed 0 is a seed, and one second is a timeout');
  const refused = (values) => { try { readOptions(values); } catch (error) { return error.message; } return null; };
  assert.equal(refused({ max: '0' }), '--max must be a whole number from 1. Got "0".');
  assert.equal(refused({ seed: '-1' }), '--seed must be a whole number from 0. Got "-1".');
  assert.equal(refused({ jobs: '0' }), '--jobs must be a whole number from 1. Got "0".');
  assert.equal(refused({ timeout: '0' }), '--timeout must be a whole number from 1 to 600. Got "0".');
  assert.equal(refused({ timeout: '2.5' }), '--timeout must be a whole number from 1 to 600. Got "2.5".');
  assert.equal(refused({ timeout: '601' }), '--timeout must be a whole number from 1 to 600. Got "601".', 'ten minutes is the most a defect may run, which is what the help says');
  assert.equal(refused({ timeout: '99999' }), '--timeout must be a whole number from 1 to 600. Got "99999".');
  assert.equal(readOptions({ timeout: '600' }).plan.timeoutSec, 600, 'and ten minutes itself is allowed');
  assert.equal(refused({ jobs: 'many' }), '--jobs must be a whole number from 1. Got "many".');
  assert.equal(readOptions({ min: '0' }).min, 0);
  assert.equal(readOptions({ min: '100' }).min, 100);
  assert.equal(readOptions({}).min, null);
  assert.equal(refused({ min: '-1' }), '--min is a percent from 0 to 100. Got "-1".');
  assert.equal(refused({ min: '101' }), '--min is a percent from 0 to 100. Got "101".');
  assert.deepEqual(readOptions({ lines: '3-3' }).lines, { from: 3, to: 3 }, 'one line is a range');
  assert.deepEqual(readOptions({ lines: '44-69' }).lines, { from: 44, to: 69 });
  assert.deepEqual(readOptions({ lines: '1-5' }).lines, { from: 1, to: 5 }, 'the first line of a file is line 1');
  assert.equal(readOptions({}).lines, null);
  for (const bad of ['4-3', '0-3', '3', 'a-b', '3-']) assert.match(refused({ lines: bad }), new RegExp(`^--lines takes two line numbers, like --lines 40-66, the first not after the second\\. Got "${bad}"\\.$`));
});

test('the default limit of a defect is three times the unmodified run plus five seconds, from 10 to 600, and --timeout replaces it', () => {
  // Every check that a test of this repo runs is fast enough to land on the floor, so only a direct look at the formula sees a limit that is too short.
  // A limit too short counts a slow run as a caught defect, and the score would rise for the wrong reason.
  assert.equal(limitOf(0.1), 10, 'a quick check gets the floor of ten seconds');
  assert.equal(limitOf(1), 10, 'three plus five is eight, below the floor');
  assert.equal(limitOf(2), 11, 'three times two plus five');
  assert.equal(limitOf(2.2), 12, 'a part of a second rounds up: 11.6 is 12');
  assert.equal(limitOf(100), 305);
  assert.equal(limitOf(198), 599);
  assert.equal(limitOf(199), 600, 'ten minutes is the most');
  assert.equal(limitOf(10000), 600);
  assert.equal(limitOf(100, 7), 7, 'an explicit --timeout replaces the formula, below the floor too');
  assert.equal(limitOf(0.1, 600), 600);
  assert.equal(limitOf(100, null), 305, 'no --timeout is the formula');
});

test('it plants every edit it can make, counts what the check noticed, lists what it did not, and leaves the project as it was', () => {
  const { box, verify, run } = toy();
  const temp = path.join(box.dir, 'temp');
  fs.mkdirSync(temp);
  assert.equal(run().code, 0);
  const before = tree(box.project);
  const ledger = fs.readFileSync(path.join(box.project, 'verify', 'ledger.tsv'), 'utf8');

  const result = cli(['verify', '--root', box.project, 'mutate', 'pay-rules', '--jobs', '4', '--timeout', '60'], { cwd: box.project, env: { ...box.env, TMPDIR: temp, TEMP: temp, TMP: temp } });
  assert.equal(result.code, 0, result.err + result.out);
  assert.match(result.out, /^\$ node verify\/pay\.check\.mjs$/m, 'the command that runs on each defect is printed first');
  assert.match(result.out, /^mutate pay-rules$/m);
  assert.match(result.out, /^files lib\/pay\.mjs$/m, 'the default is the covered code, and not the check that sits in verify/');
  assert.match(result.out, /^planted 25 edits, every one this command can make here\.$/m);
  assert.match(result.out, /^killed {4}21\. The check failed on a planted defect\.$/m);
  assert.match(result.out, /^survived {2}4\. The check passed with the defect in place\.$/m);
  assert.match(result.out, /^invalid {3}0\./m);
  assert.match(result.out, /^score {5}21 of 25 caught of the defects that ran, 84%\.$/m);
  const survivors = lines(result.out, /^ {2}lib\/pay\.mjs:\d+ {2}/);
  assert.equal(survivors.length, 4, survivors.join('\n'));
  assert.ok(survivors.some((line) => /lib\/pay\.mjs:2 {2}condition: state\.status !== 'open' becomes false/.test(line)), 'a closed order was never paid');
  assert.ok(survivors.some((line) => /lib\/pay\.mjs:2 {2}throw: delete throw new Error/.test(line)));
  assert.ok(survivors.some((line) => /lib\/pay\.mjs:2 {2}throw: .* becomes return state;/.test(line)));
  assert.ok(survivors.some((line) => /lib\/pay\.mjs:3 {2}operand: delete !Number\.isInteger\(amount\) \|\|/.test(line)), 'a fraction was never paid');
  assert.match(result.out, /^survivors\. Each is a defect the check did not notice\.$/m);
  assert.match(result.out, /^next\. Read each survivor: is it a gap in the check, or an edit that changes nothing\? For a gap, add a case that fails with that defect in, then run this again\. --min <percent> makes a lower score exit 1\.$/m, 'a report with survivors ends by saying what to do with them');
  assert.equal(lines(result.out, /^next\. /).length, 1);
  assert.match(result.out, /What this cannot show\. A survivor is a defect the check did not notice, or an edit that changes nothing a person could see/);
  assert.equal(lines(result.out, /^(What this cannot show|A count is about|Edits are single|The automatic edits)/).length, 4, 'the limits are four short lines and not one long one');
  assert.match(result.err, /25 of 25 defects run/);

  assert.deepEqual(tree(box.project, { evidence: false }), Object.fromEntries(Object.entries(before).filter(([name]) => !name.startsWith('verify/mutation') && !name.startsWith('verify/red') && name !== 'verify/history.tsv')), 'every file of the project is as it was');
  assert.deepEqual(fs.readdirSync(temp), [], 'the copies are gone from the temp folder');
  assert.equal(fs.readFileSync(path.join(box.project, 'verify', 'ledger.tsv'), 'utf8'), ledger, 'the ledger is for run and sync to change, not mutate');

  const report = fs.readFileSync(path.join(box.project, 'verify', 'mutation', 'pay-rules.txt'), 'utf8');
  assert.match(report, /^\$ node verify\/pay\.check\.mjs\nmutate pay-rules/);
  assert.equal(lines(report, /^ {2}survived /).length, 4, 'the report lists every defect and what became of it');
  assert.equal(lines(report, /^ {2}killed /).length, 21);
  const history = fs.readFileSync(path.join(box.project, 'verify', 'history.tsv'), 'utf8').trim().split('\n').pop();
  assert.match(history, /\tpay-rules\tmutate\t/);
  assert.match(history, /killed 21, survived 4, invalid 0\. 25 planted\. Report in verify\/mutation\/pay-rules\.txt/);
  assert.match(history, /killed 21 of 25$/);

  const red = fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8');
  assert.match(red, /^# made by 100x verify mutate\n# command: node verify\/pay\.check\.mjs\n# defect: lib\/pay\.mjs:\d+ .+\n# exit: 1\n# digest: [0-9a-f]{16}\nFAIL {2}pay-rules\. a planted defect made the check fail at lib\/pay\.mjs:\d+/);
  assert.doesNotMatch(red, /verify-mutate-|\/private\/|copy-0/, 'the folder the copy ran in is not written into a file that goes into git');
  const status = verify('status');
  assert.equal(status.code, 0, status.out);
  assert.match(status.out, /^holds +pay-rules/m);
  assert.doesNotMatch(status.out, /typed by hand/, 'a failing run the tool made is not named as typed by hand');
  assert.deepEqual(checkLedger(box.project).warnings.filter((line) => /typed by hand/.test(line)), []);
  box.cleanup();
});

// A check that names a folder of this machine when it fails, the way a test that makes its own temp folder does, however the system spells it.
const CHECK_NAMING_PLACES = [
  "import fs from 'node:fs';",
  "import os from 'node:os';",
  "import path from 'node:path';",
  "import { pathToFileURL } from 'node:url';",
  "import { pay } from '../lib/pay.mjs';",
  "const got = pay({ total: 3, status: 'open', paid: 0 }, 1);",
  'if (got.paid !== 1) {',
  "  const places = [fs.realpathSync.native(os.tmpdir()), os.tmpdir(), os.homedir()].map((folder) => path.join(folder, 'notes', 'edits.json'));",
  "  const where = [process.cwd(), import.meta.url, pathToFileURL(os.tmpdir()).href, pathToFileURL(os.homedir()).href];",
  "  console.log(`FAIL  pay-rules. got ${got.paid}. See ${places.join(' and ')} (the root is /). Ran in ${where.join(' ')}`);",
  '  process.exit(1);',
  '}',
  "console.log('pass  pay-rules');",
  '',
].join('\n');

test('a failing run that names the temp folder or the home folder of this machine is kept without them, so no path of it goes into git', () => {
  // The failing run the tool keeps for a row whose check names those places, and the sandbox it ran in.
  const kept = (env = {}) => {
    const { box, verify, run } = toy({ check: CHECK_NAMING_PLACES, env });
    assert.equal(run().code, 0);
    const result = verify('mutate', 'pay-rules', '--lines', '5-6', '--jobs', '2', '--timeout', '60');
    assert.equal(result.code, 0, result.err + result.out);
    assert.equal(verify('status').code, 0, 'the digest covers the text as it is kept, so the row still holds');
    return { box, red: fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8') };
  };

  const { box, red } = kept();
  assert.match(red, /^FAIL {2}pay-rules\. got -?\d+\. See .*edits\.json/m, 'the failing run names the places the check printed');
  assert.match(red, /See <tmp>.notes.edits\.json and <tmp>.notes.edits\.json and ~.notes.edits\.json/, 'the temp folder is written <tmp>, the home folder ~');
  assert.match(red, /Ran in <project> file:\/\/<project>.verify.pay\.check\.mjs file:\/\/<tmp> file:\/\/~$/m, 'the folder of the copy is <project>, and each place is written the same way as a file address');
  for (const folder of [os.tmpdir(), fs.realpathSync.native(os.tmpdir()), box.home, box.dir, 'verify-mutate-']) assert.ok(!red.includes(folder), `${folder} is not written into a file that goes into git`);
  box.cleanup();

  // A home folder that is only a root names nothing. Writing it as ~ would put a ~ in place of every slash of every path.
  // Windows cannot be given a lone slash as its home: on the runner os.homedir() threw ENOENT inside the check (uv_os_homedir), so the root
  // of a drive is the home that is only a root there.
  const rootHome = process.platform === 'win32' ? path.parse(os.tmpdir()).root : '/';
  const rootPlace = path.join(rootHome, 'notes', 'edits.json').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const rooted = kept({ HOME: rootHome, USERPROFILE: rootHome });
  assert.match(rooted.red, new RegExp(`See <tmp>.notes.edits\\.json and <tmp>.notes.edits\\.json and ${rootPlace}`), 'the temp folder is still written <tmp>, and the root is left as it is');
  assert.match(rooted.red, /\(the root is \/\)/, 'a lone slash is still a slash');
  assert.ok(!rooted.red.includes('~'), 'a home folder that is only a root is left alone');
  rooted.box.cleanup();

  // A home folder with a space in it, as people have, is a file address with %20 in it. Both spellings are written as ~.
  const spaced = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'home dir '));
  const apart = kept({ HOME: spaced, USERPROFILE: spaced });
  assert.match(apart.red, /and ~.notes.edits\.json \(the root is \/\)\. Ran in <project> file:\/\/<project>.verify.pay\.check\.mjs file:\/\/<tmp> file:\/\/~$/m, 'the home folder is ~ as a path and as a file address');
  for (const spelling of [spaced, path.basename(spaced), encodeURIComponent(path.basename(spaced))]) assert.ok(!apart.red.includes(spelling), `${spelling} is not written into a file that goes into git`);
  apart.box.cleanup();
  fs.rmSync(spaced, { recursive: true, force: true });

  // A home folder that is not a full path names nothing either. Writing it as ~ would put a ~ in place of every word that is the same.
  const relative = kept({ HOME: 'home', USERPROFILE: 'home' });
  assert.match(relative.red, /and home[/\\]notes[/\\]edits\.json \(the root is \/\)/, 'a home folder that is not a full path is left as it is');
  assert.ok(!relative.red.includes('~'), 'no word is put in place of a home folder that is not a full path');
  relative.box.cleanup();
});

// A check that fails through a dependency, which the copy reaches by a link to the node_modules of the project, and that names the folder above its
// copy, a home folder written with a slash at its end, folders whose names only start like the home folder does, and the home folder where a sentence ends.
const CHECK_THROUGH_A_DEPENDENCY = [
  "import os from 'node:os';",
  "import path from 'node:path';",
  "import { pathToFileURL } from 'node:url';",
  "import { createRequire } from 'node:module';",
  "import { pay } from '../lib/pay.mjs';",
  "const got = pay({ total: 3, status: 'open', paid: 0 }, 1);",
  'if (got.paid !== 1) {',
  "  const frame = createRequire(import.meta.url)('dep')().split('\\n')[1].trim();",
  "  const home = os.homedir().replace(/[/\\\\]+$/, '');",
  "  console.log(`FAIL  pay-rules. got ${got.paid}. ${frame}`);",
  "  console.log(`Above the copy: ${path.resolve(process.cwd(), '..')}.`);",
  "  console.log(`Home: ${os.homedir()}notes.`);",
  "  console.log(`Started in: ${process.env.INIT_CWD}.`);",
  "  console.log(`Neighbours: ${['2', '-old', '_old', '.d', 'é'].map((end) => `${home}${end}/x`).join(' ')} ${pathToFileURL(`${home} copy`).href}`);",
  "  console.log(`Ends: ${home}. ${home}, (${home}) ${home}: '${home}' ${home}/y`);",
  '  process.exit(1);',
  '}',
  "console.log('pass  pay-rules');",
  '',
].join('\n');

test('a failing run is kept without the project its copy links node_modules from or the folder above the copy, and a folder that only starts like the home folder stays as it was', () => {
  const env = {};
  const { box, run } = toy({ check: CHECK_THROUGH_A_DEPENDENCY, env });
  // A home folder written with a slash at its end, as HOME often is, and the folders that begin with its name.
  env.HOME = box.home + path.sep;
  env.USERPROFILE = env.HOME;
  // The folder the tool was started in is the project: npm says so in the environment of a script it starts, and a shell passes that on.
  env.INIT_CWD = box.project;
  const dependency = path.join(box.project, 'node_modules', 'dep');
  write(path.join(dependency, 'package.json'), '{ "name": "dep", "main": "index.js" }\n');
  write(path.join(dependency, 'index.js'), "module.exports = () => new Error('where').stack;\n");
  assert.equal(run().code, 0);
  const kept = (...root) => {
    const result = cli(['verify', '--root', ...(root.length ? root : [box.project]), 'mutate', 'pay-rules', '--lines', '5-6', '--jobs', '2', '--timeout', '60'], { cwd: box.project, env: { ...box.env, ...env } });
    assert.equal(result.code, 0, result.err + result.out);
    return fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8');
  };
  const red = kept();
  const line = (start) => red.split('\n').find((text) => text.startsWith(start))?.replaceAll('\\', '/') ?? `(no line starts with ${start})`;

  assert.match(red, /at module\.exports \(<project>[/\\]node_modules[/\\]dep[/\\]index\.js:1:\d+\)/, 'a frame inside the linked dependency names the project as <project>, as a frame of the copy does');
  assert.ok(!red.includes(box.project), 'the folder of the project is not written into a file that goes into git');
  assert.equal(line('Above the copy:'), 'Above the copy: <tmp>.', 'the folder above the copy, which has a random name, is written as the temp folder');
  assert.ok(!red.includes('verify-mutate-'), 'the random name of the folder the copies live in is not kept');
  assert.equal(line('Started in:'), 'Started in: <project>.', 'the folder the tool was started in is the project, and is written as it is');
  assert.equal(line('Home:'), 'Home: ~/notes.', 'a home folder written with a slash at its end still leaves the slash of the path that follows it');
  assert.equal(line('Ends:'), "Ends: ~. ~, (~) ~: '~' ~/y", 'the home folder is a word wherever a sentence, a list, a bracket or a quote ends it');

  // A folder whose name goes on after the home folder's is another folder, however the name goes on, and is left as it is.
  const neighbours = line('Neighbours:');
  for (const end of ['2', '-old', '_old', '.d', 'é']) {
    assert.ok(neighbours.includes(`/home${end}/x`), `a folder whose name goes on with ${end} is left as it is`);
    assert.ok(!neighbours.includes(`~${end}`), `no word is put in the middle of a name that goes on with ${end}`);
  }
  assert.match(neighbours, / file:\/\/<tmp>\/100x-test-[^/\s]+\/home%20copy$/, 'a file address whose name goes on with %20 is left as it is, after its temp folder');
  assert.ok(!neighbours.includes('file://~'), 'no word is put in the middle of a file address either');

  // A project reached through a link, as /tmp is on a Mac. Node names the folder the link leads to, and the tool was told the link.
  const link = path.join(box.dir, 'link-to-project');
  symlink(box.project, link);
  env.INIT_CWD = link;
  const through = kept(link);
  assert.match(through, /^Started in: <project>\.$/m, 'the link the tool was given is the project too');
  assert.match(through, /at module\.exports \(<project>[/\\]node_modules[/\\]dep[/\\]index\.js:1:\d+\)/, 'a project given by a link is written as <project> where node names the folder behind the link');
  assert.ok(!through.includes(box.project) && !through.includes(link), 'neither the link nor the folder behind it is written into a file that goes into git');
  box.cleanup();
});

// A check that fails with more output than is kept, whatever the lines in `printing` write, and that ends on the other stream with words that look like places but are not.
const checkPrinting = (printing) => [
  "import os from 'node:os';",
  "import { pay } from '../lib/pay.mjs';",
  "const got = pay({ total: 3, status: 'open', paid: 0 }, 1);",
  'if (got.paid !== 1) {',
  "  const there = [os.tmpdir(), os.homedir(), process.cwd()].join(' ');",
  ...printing.map((line) => `  ${line}`),
  "  console.error(`Seen on the other stream: ${there}`);",
  "  console.error('Plain: a-b_c 12:3 (x) [y] \"q\" ~ <tmp> <project> file://<tmp> ~2');",
  "  console.log(`FAIL  pay-rules. got ${got.paid}.`);",
  // The exit code is set and not exited with, so that a pipe is emptied of a very long line before the process ends.
  '  process.exitCode = 1;',
  "} else console.log('pass  pay-rules');",
  '',
].join('\n');

test('a long failing run is written without its places first and cut to its end after, and what is not a place is kept word for word', () => {
  const kept = (printing) => {
    const { box, verify, run } = toy({ check: checkPrinting(printing) });
    assert.equal(run().code, 0);
    const result = verify('mutate', 'pay-rules', '--lines', '5-6', '--jobs', '2', '--timeout', '60');
    assert.equal(result.code, 0, result.err + result.out);
    return { box, red: fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8') };
  };
  const named = (box) => [os.tmpdir(), fs.realpathSync.native(os.tmpdir()), box.home, box.project];

  // What is kept of the run: the lines after the one that names the defect.
  const output = (red) => red.split('\n').slice(6, -1);

  // More lines than are kept: the last 200 are, and each place in them is a word.
  const many = kept(['for (let n = 0; n < 300; n += 1) console.log(`line ${n} ${there}`);']);
  assert.equal(output(many.red).length, 200, 'the last 200 lines of a longer run are kept');
  assert.ok(output(many.red).includes('line 299 <tmp> ~ <project>'), 'it is the end of the run that is kept, and each place in it is a word');
  assert.ok(!many.red.includes('line 0 '), 'the start of a run longer than 200 lines is cut');
  assert.match(many.red, /^Seen on the other stream: <tmp> ~ <project>$/m, 'the other output stream is written the same way');
  assert.match(many.red, /^Plain: a-b_c 12:3 \(x\) \[y\] "q" ~ <tmp> <project> file:\/\/<tmp> ~2$/m, 'words that are not places, and the words that stand for places, are kept as they were, so writing a run again changes nothing');
  for (const folder of named(many.box)) assert.ok(!many.red.includes(folder), `${folder} is not written into a file that goes into git`);
  many.box.cleanup();

  // More characters than are kept, in one line: the cut falls in the middle of the line, after the places in it are words, so no place is left half written.
  const wide = kept(["console.log(('x' + there + ' ').repeat(4000));"]);
  assert.equal(output(wide.red).join('\n').length, 20 * 1024, 'the last 20 KB of a longer run are kept');
  assert.ok(output(wide.red).some((text) => /^FAIL {2}pay-rules\. got -?\d+\.$/.test(text)), 'it is the end of the run that is kept, with the line that came after the long one');
  assert.match(wide.red, /x<tmp> ~ <project> x<tmp> ~ <project> /, 'a place that follows a word with no space between is still written as a word');
  for (const folder of named(wide.box)) assert.ok(!wide.red.includes(folder), `${folder} is not written into a file that goes into git`);
  wide.box.cleanup();
});

test('the same seed picks the same defects, parallel copies agree with one, and --lines and --max narrow the plan', () => {
  const { box, run } = toy();
  assert.equal(run().code, 0);
  const mutate = (...args) => {
    const result = cli(['verify', '--root', box.project, 'mutate', 'pay-rules', '--json', '--timeout', '60', ...args], { cwd: box.project, env: box.env });
    assert.equal(result.code, 0, result.err + result.out);
    return JSON.parse(result.out);
  };
  const names = (result) => result.defects.map((defect) => `${defect.status} ${defect.line} ${defect.label}`);

  const one = mutate('--max', '6', '--seed', '2');
  assert.equal(one.planted, 6);
  assert.equal(one.possible, 25);
  assert.equal(one.max, 6);
  assert.equal(one.seed, 2);
  assert.deepEqual(names(mutate('--max', '6', '--seed', '2')), names(one), 'a number can be rerun');
  assert.notDeepEqual(names(mutate('--max', '6', '--seed', '3')), names(one), 'another seed plants other defects');
  assert.equal(one.killed + one.survived + one.invalid, one.planted, 'every defect planted reaches a result');

  const narrow = mutate('--lines', '3-3', '--jobs', '1');
  assert.ok(narrow.planted > 0 && narrow.defects.every((defect) => defect.line === 3), 'only edits that start on the lines asked for');
  assert.deepEqual(narrow.lines, { from: 3, to: 3 });
  assert.deepEqual(names(mutate('--lines', '3-3', '--jobs', '3')), names(narrow), 'parallel copies give the same result as one');
  assert.ok(narrow.defects.some((defect) => defect.status === 'survived' && /Number\.isInteger/.test(defect.label)));
  box.cleanup();
});

test('it refuses to measure when the check is red as it is, and when it is asked for what it cannot do, and writes nothing', () => {
  const { box, verify } = toy({ check: CHECK.replace('pay it all', 'pay it all wrong').replace("status: 'paid', paid: 3", "status: 'open', paid: 3") });
  const before = tree(box.project);
  const red = verify('mutate', 'pay-rules', '--timeout', '30');
  assert.equal(red.code, 1);
  assert.match(red.err, /the check is red on the code as it is \(exit 1\), so there is nothing to measure against\. Fix it first: 100x verify run pay-rules\. Its last lines:\n {4}FAIL {2}pay it all wrong/);
  assert.deepEqual(tree(box.project), before, 'nothing is written when nothing was measured');

  const fresh = toy();
  const refuse = (args, message) => {
    const result = fresh.verify('mutate', 'pay-rules', ...args);
    assert.equal(result.code, 1, args.join(' ') + '\n' + result.out);
    assert.match(result.err, message, args.join(' '));
    assert.doesNotMatch(result.out, /^\$ /m, 'a call that is refused before anything ran does not name a command that never ran');
  };
  refuse(['--file', 'README.md'], /README\.md is not covered by pay-rules, so a defect there is not this check's to catch/);
  refuse(['--lines', '5-2'], /--lines takes two line numbers, like --lines 40-66, the first not after the second\. Got "5-2"\./);
  refuse(['--lines', '3'], /--lines takes two line numbers.* Got "3"\./);
  refuse(['--max', '0'], /--max must be a whole number from 1\. Got "0"\./);
  refuse(['--jobs', '1.5'], /--jobs must be a whole number from 1\. Got "1\.5"\./);
  refuse(['--timeout', '601'], /--timeout must be a whole number from 1 to 600\. Got "601"\./);
  refuse(['--min', '150'], /--min is a percent from 0 to 100\. Got "150"\./);
  // A second word after the property is a mistake, and it is said. Every command that takes one property says it, and the one that plants defects says what to use.
  const extra = fresh.verify('mutate', 'pay-rules', 'bogus-extra', '--max', '1');
  assert.equal(extra.code, 1, extra.out);
  assert.equal(extra.err.trim(), '100x: 100x verify mutate takes one property, and "bogus-extra" came after pay-rules. Name the files to plant defects in with --file <path>. 100x verify --help shows the options.');
  assert.doesNotMatch(extra.out, /^\$ /m, 'nothing ran');
  for (const sub of ['run', 'sync', 'amend', 'retire', 'history']) {
    const said = fresh.verify(sub, 'pay-rules', 'extra', 'words');
    assert.equal(said.code, 1, sub + '\n' + said.out + said.err);
    assert.equal(said.err.trim(), `100x: 100x verify ${sub} takes one property, and "extra words" came after pay-rules. 100x verify --help shows the options.`, sub);
  }
  // A command that takes any number of words is not held to one, and with --all it is the --all refusal that speaks, since that is where a property id is wrong.
  const several = fresh.verify('cover', 'lib/pay.mjs', 'lib/other.mjs');
  assert.doesNotMatch(several.err, /takes one property/, 'cover takes any number of paths');
  assert.match(several.out, /lib\/pay\.mjs/);
  assert.match(several.out, /lib\/other\.mjs/);
  assert.match(fresh.verify('mutate', '--all', 'pay-rules', 'extra').err, /--all measures every property as the ledger covers it, so it takes no property id/);
  refuse(['--lines', '40-50'], /no edit this command knows how to make was found in lib\/pay\.mjs between lines 40 and 50/);
  refuse(['--edits', 'x.json', '--file', 'lib/pay.mjs'], /--edits names its own files and places, so it does not take --file or --lines/);
  refuse(['--edits', 'no-such-edits.json'], /cannot read no-such-edits\.json: there is no such file\. The file holds a list of edits, such as \[\{"file"/);
  assert.doesNotMatch(fresh.verify('mutate', 'pay-rules', '--edits', 'no-such-edits.json').err, /ENOENT|\/private\/|\/tmp\//, 'what the system said and the path of this machine are not shown');
  assert.match(fresh.verify('mutate', 'nope').err, /nope/);
  assert.match(fresh.verify('mutate').err, /Usage: 100x verify mutate <id>.*Or 100x verify mutate --all for every property\. 100x verify --help says what each option does\./);

  const only = toy({ covers: 'verify/pay.check.mjs' });
  const nothing = only.verify('mutate', 'pay-rules');
  assert.equal(nothing.code, 1);
  assert.match(nothing.err, /pay-rules covers no JavaScript or TypeScript code outside tests and verify\/.*Name a covered file with --file, or write the edits yourself and pass them with --edits <file>/s);
  assert.equal(only.verify('mutate', 'pay-rules', '--file', 'verify/pay.check.mjs', '--lines', '3-3', '--timeout', '30').code, 0, '--file reaches a file that the default leaves out');
  for (const one of [box, fresh.box, only.box]) one.cleanup();
});

test('--min turns a score under the percent into exit 1, and --json says every defect without the output of a run', () => {
  const { box, run } = toy();
  assert.equal(run().code, 0);
  const args = ['verify', '--root', box.project, 'mutate', 'pay-rules', '--lines', '2-3', '--jobs', '3', '--timeout', '60'];
  const strict = cli([...args, '--min', '95'], { cwd: box.project, env: box.env });
  assert.equal(strict.code, 1, strict.out);
  assert.match(strict.out, /^score {5}\d+ of \d+ caught of the defects that ran, \d+(?:\.\d)?%\.$/m);
  const lax = cli([...args, '--min', '10', '--json'], { cwd: box.project, env: box.env });
  assert.equal(lax.code, 0, lax.err);
  const json = JSON.parse(lax.out);
  for (const key of ['file', 'line', 'op', 'label', 'status']) assert.ok(key in json.defects[0], key);
  assert.ok(json.defects.every((defect) => !('output' in defect)), 'the output of a run is in the report file and not in the JSON');
  assert.deepEqual(json.written, ['verify/mutation/pay-rules.txt', 'verify/red/pay-rules.txt']);
  assert.ok(json.score > 0 && json.score < 1);
  box.cleanup();
});

test('a floor is missed when the score without the defects that only ran out of time is under it, and a run that scored nothing misses no floor', () => {
  const run = (killed, survived, timedOut) => ({ score: killed + survived ? killed / (killed + survived) : null, scoreWithoutTimeouts: killed + survived ? (killed - timedOut) / (killed + survived) : null });
  assert.equal(underFloor(run(8, 2, 0), 80), false, 'a score that meets the floor exactly meets it');
  assert.equal(underFloor(run(29, 21, 0), 58), false, '29 of 50 is 58 percent, which 29 / 50 * 100 writes as 57.99999999999999, and it meets a floor of 58');
  assert.equal(underFloor(run(29, 21, 0), 59), true, 'and it still misses a floor of 59');
  assert.equal(underFloor(run(7, 3, 0), 70), false, '7 of 10 meets 70');
  assert.equal(underFloor(run(6999, 3001, 0), 70), true, 'one defect short of 70 percent of ten thousand is short');
  assert.equal(underFloor(run(8, 2, 0), 81), true);
  assert.equal(underFloor(run(8, 2, 3), 80), true, 'three of the eight only ran out of time, so 5 of 10 is what counts');
  assert.equal(underFloor(run(8, 2, 3), 50), false);
  assert.equal(underFloor(run(8, 2, 3), 51), true);
  assert.equal(underFloor(run(0, 0, 0), 100), false, 'no defect reached the check, so there is nothing under a floor');
  assert.equal(underFloor(run(8, 2, 3), null), false, 'no floor, no miss');
  assert.equal(underFloor(run(1, 0, 0), 0), false);
});

// A check that reads a file that git ignores. In the project it passes, and in a copy of what git lists it cannot.
const NEEDS_DATA = [
  "import fs from 'node:fs';",
  "import { pay } from '../lib/pay.mjs';",
  "if (!fs.existsSync(new URL('../data.txt', import.meta.url))) { console.log('FAIL  missing data'); process.exitCode = 1; }",
  "else if (pay({ total: 3, status: 'open', paid: 0 }, 1).paid !== 1) { console.log('FAIL  pay one'); process.exitCode = 1; }",
  "else console.log('pass  pay');",
  '',
].join('\n');
function gitToy(ignored) {
  const made = toy({ check: NEEDS_DATA });
  const git = (...args) => spawnSync('git', args, { cwd: made.box.project, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  write(path.join(made.box.project, '.gitignore'), ignored.map((name) => name + '\n').join(''));
  for (const name of ignored) write(path.join(made.box.project, name.replace(/\/$/, '') + (name.endsWith('/') ? '/file.txt' : '')), 'x\n');
  write(path.join(made.box.project, 'data.txt'), 'x\n');
  return made;
}

test('a check that is green in the project and red in the copy is refused with the files that git ignores and the copy lacks, and not with advice that goes in a circle', () => {
  const one = gitToy(['data.txt']);
  assert.equal(one.run().code, 0, 'it passes in the project');
  const refused = one.verify('mutate', 'pay-rules', '--timeout', '30');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /the check is red on the code as it is \(exit 1\), so there is nothing to measure against\. Fix it first: 100x verify run pay-rules\. Its last lines:\n {4}FAIL {2}missing data\n {2}The copy holds the files git lists, with node_modules linked\. This is in the project and not in the copy, because git ignores it: data\.txt\. A check that reads one of them is red in the copy and green in the project\./);
  one.box.cleanup();

  // Several are named, five at most, and a folder that is ignored whole is named once, with a slash.
  const several = gitToy(['data.txt', '.env', 'dist/', 'cache/', 'out.log', 'a.tmp', 'b.tmp']);
  const many = several.verify('mutate', 'pay-rules', '--timeout', '30');
  assert.match(many.err, /These are in the project and not in the copy, because git ignores them: [^\n]*\. A check that reads one of them/);
  const named = /git ignores them: ([^\n]*)\. A check/.exec(many.err)[1];
  assert.equal(named, '.env, a.tmp, b.tmp, cache/, data.txt and 2 more', 'seven things are ignored, in the order git lists them, and five are named: a folder that is ignored whole is one name with a slash');
  several.box.cleanup();
  const five = gitToy(['data.txt', '.env', 'dist/', 'cache/', 'out.log']);
  assert.match(five.verify('mutate', 'pay-rules', '--timeout', '30').err, /git ignores them: \.env, cache\/, data\.txt, dist\/, out\.log\. A check/, 'five are named whole, with no count after them');
  five.box.cleanup();
  const six = gitToy(['data.txt', '.env', 'dist/', 'cache/', 'out.log', 'a.tmp']);
  assert.match(six.verify('mutate', 'pay-rules', '--timeout', '30').err, /git ignores them: \.env, a\.tmp, cache\/, data\.txt, dist\/ and 1 more\. A check/, 'a sixth is counted and not named');
  six.box.cleanup();

  // Nothing is said when nothing is left out, and in a folder that is not a git project there is nothing to say.
  const plain = toy({ check: NEEDS_DATA });
  const none = plain.verify('mutate', 'pay-rules', '--timeout', '30');
  assert.match(none.err, /FAIL {2}missing data/);
  assert.doesNotMatch(none.err, /git ignores/);
  plain.box.cleanup();
  const clean = toy({ check: NEEDS_DATA });
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: clean.box.project }).status, 0);
  assert.doesNotMatch(clean.verify('mutate', 'pay-rules', '--timeout', '30').err, /git ignores/, 'a git project with nothing ignored has nothing to name');
  clean.box.cleanup();
});

test('--keep names the folder of the copies in the report, in the JSON and in a refusal, and without it nothing is named and nothing is left', () => {
  const { box, verify } = toy();
  const temp = path.join(box.dir, 'temp');
  fs.mkdirSync(temp);
  const env = { ...box.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  const mutate = (...args) => cli(['verify', '--root', box.project, 'mutate', 'pay-rules', '--max', '2', '--timeout', '30', ...args], { cwd: box.project, env });
  assert.equal(verify('run').code, 0);

  const kept = mutate('--keep');
  assert.equal(kept.code, 0, kept.err + kept.out);
  const folders = fs.readdirSync(temp);
  assert.equal(folders.length, 1, 'one run leaves one folder: ' + folders);
  const folder = path.join(temp, folders[0]);
  assert.deepEqual(fs.readdirSync(folder), ['copy-0'], 'one job makes one copy, and a folder of copies holds nothing else');
  assert.match(kept.out, new RegExp(`\\n\\nThe copies are kept in ${folder.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}\\. Delete that folder when you are done with it\\.\\n\\n`));
  assert.equal(fs.readFileSync(path.join(folder, 'copy-0', 'lib', 'pay.mjs'), 'utf8'), fs.readFileSync(path.join(box.project, 'lib', 'pay.mjs'), 'utf8'), 'the copy is the code as it was, with the last defect taken out again');
  const asJson = JSON.parse(mutate('--keep', '--json').out);
  assert.equal(asJson.kept, fs.readdirSync(temp).map((name) => path.join(temp, name)).find((name) => name !== folder), '--json names the folder of that run');
  assert.equal(fs.readdirSync(temp).length, 2);

  const plainRun = mutate();
  assert.doesNotMatch(plainRun.out, /kept in/);
  assert.equal(fs.readdirSync(temp).length, 2, 'a run without --keep leaves nothing new');
  assert.equal('kept' in JSON.parse(mutate('--json').out), false);
  for (const name of fs.readdirSync(temp)) fs.rmSync(path.join(temp, name), { recursive: true, force: true });

  // A refusal says where the copies are too, since they stay.
  const red = toy({ check: "console.log('FAIL  pay. it is red as it is');\nprocess.exitCode = 1;\n" });
  const redTemp = path.join(red.box.dir, 'temp');
  fs.mkdirSync(redTemp);
  const refused = cli(['verify', '--root', red.box.project, 'mutate', 'pay-rules', '--keep', '--timeout', '30'], { cwd: red.box.project, env: { ...red.box.env, TMPDIR: redTemp, TEMP: redTemp, TMP: redTemp } });
  assert.equal(refused.code, 1);
  const left = fs.readdirSync(redTemp);
  assert.equal(left.length, 1, 'the copies of a refused run stay when they were asked to');
  assert.ok(refused.err.includes(`The copies are kept in ${path.join(redTemp, left[0])}. Delete that folder when you are done with it.`), refused.err);
  const refusedGone = cli(['verify', '--root', red.box.project, 'mutate', 'pay-rules', '--timeout', '30'], { cwd: red.box.project, env: { ...red.box.env, TMPDIR: redTemp, TEMP: redTemp, TMP: redTemp } });
  assert.doesNotMatch(refusedGone.err, /kept in/);
  assert.equal(fs.readdirSync(redTemp).length, 1, 'a refused run without --keep leaves nothing new');
  red.box.cleanup();
  box.cleanup();
});

test('a defect that never ends is stopped with everything it started, and no file or process is left behind', () => {
  const box = sandbox();
  const pidFile = path.join(box.dir, 'pid.txt');
  const temp = path.join(box.dir, 'temp');
  fs.mkdirSync(temp);
  write(path.join(box.project, 'lib', 'count.mjs'), 'export function count(n) {\n  let total = 0;\n  for (let i = 0; i < n; i = i + 1) total += 2;\n  return total;\n}\n');
  // The check starts a helper that outlives it, and records the helper's number too. It stops the helper itself when it ends in its own way, so
  // that only a run the tool has to stop leaves one for the tool to find.
  write(path.join(box.project, 'verify', 'count.check.mjs'), [
    "import fs from 'node:fs';",
    "import { spawn } from 'node:child_process';",
    "import { count } from '../lib/count.mjs';",
    "const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "if (process.env.PIDFILE) fs.appendFileSync(process.env.PIDFILE, process.pid + '\\n' + helper.pid + '\\n');",
    'const got = count(3);',
    'helper.kill();',
    "if (got !== 6) { console.log('FAIL  count. got ' + got); process.exitCode = 1; } else console.log('pass  count');",
    '',
  ].join('\n'));
  const env = { ...box.env, PIDFILE: pidFile, TMPDIR: temp, TEMP: temp, TMP: temp };
  const verify = (...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env });
  assert.equal(verify('add', 'count-rules', '--kind', 'invariant', '--property', 'count doubles a whole number of steps', '--covers', 'lib/count.mjs', '--command', 'node verify/count.check.mjs', '--level', 'sampled').code, 0);
  const before = tree(box.project);
  fs.writeFileSync(path.join(box.dir, 'edits.json'), JSON.stringify([
    { file: 'lib/count.mjs', find: 'i = i + 1', replace: 'i = i - 1', why: 'the loop counts down and never ends' },
    { file: 'lib/count.mjs', find: 'return total;', replace: 'return total + 1;', why: 'one too many' },
    { file: 'lib/count.mjs', find: 'total += 2', replace: 'total = total + 2', why: 'the same sum written another way' },
    { file: 'lib/count.mjs', find: 'let total = 0', replace: 'let total = 0.0', why: 'the same zero written another way' },
  ]));
  const started = Date.now();
  const result = cli(['verify', '--root', box.project, 'mutate', 'count-rules', '--edits', path.join(box.dir, 'edits.json'), '--timeout', '8', '--jobs', '2', '--json'], { cwd: box.project, env });
  assert.equal(result.code, 0, result.err + result.out);
  assert.ok(Date.now() - started < 120000, 'the run ended');
  const json = JSON.parse(result.out);
  assert.deepEqual([json.planted, json.killed, json.survived, json.invalid, json.timedOut], [4, 2, 2, 0, 1]);
  assert.deepEqual([json.score, json.scoreWithoutTimeouts], [0.5, 0.25], 'two of four are caught, and one of those two only ran out of time');
  assert.equal(json.defects[0].status, 'killed');
  assert.match(json.defects[0].how, /^timed out after 8 s/);
  assert.equal(json.defects[0].label, 'edit: the loop counts down and never ends');
  assert.match(json.note, /^verify\/red\/count-rules\.txt now holds the first defect caught/, 'a timeout is not kept as the failing run: the one that failed in words is');
  assert.match(fs.readFileSync(path.join(box.project, 'verify', 'red', 'count-rules.txt'), 'utf8'), /# defect: lib\/count\.mjs:\d+ edit: one too many/);

  const pids = fs.readFileSync(pidFile, 'utf8').trim().split('\n').map(Number);
  assert.ok(pids.length >= 10, 'the unmodified code ran once and each of the four defects ran once, and each started a helper: ' + pids);
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), (error) => error.code === 'ESRCH', `process ${pid} is gone, the helper of the defect that never ended too`);
  assert.deepEqual(fs.readdirSync(temp), [], 'no copy is left in the temp folder');
  const after = tree(box.project, { evidence: false });
  assert.deepEqual(after, Object.fromEntries(Object.entries(before).filter(([name]) => !name.startsWith('verify/mutation') && !name.startsWith('verify/red') && name !== 'verify/history.tsv')));
  box.cleanup();
});

test('a run that is interrupted stops what it started and leaves no copy and no process behind, on either signal', { skip: process.platform === 'win32' && 'a signal is not delivered to a process on Windows the way it is on the others' }, async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const box = sandbox();
    const pidFile = path.join(box.dir, 'pid.txt');
    const temp = path.join(box.dir, 'temp');
    fs.mkdirSync(temp);
    write(path.join(box.project, 'lib', 'count.mjs'), 'export function count(n) {\n  return n * 2;\n}\n');
    // As it is the check passes at once. With the defect it starts a helper and waits for a minute, which is a run that is slow and has to be stopped.
    write(path.join(box.project, 'verify', 'count.check.mjs'), [
      "import fs from 'node:fs';",
      "import { spawn } from 'node:child_process';",
      "import { count } from '../lib/count.mjs';",
      "fs.appendFileSync(process.env.PIDFILE, process.pid + '\\n');",
      "if (count(1) === 2) console.log('pass  count');",
      'else {',
      "  const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      "  fs.appendFileSync(process.env.PIDFILE, helper.pid + '\\n');",
      '  await new Promise((resolve) => setTimeout(resolve, 60000));',
      '}',
      '',
    ].join('\n'));
    const env = { ...box.env, PIDFILE: pidFile, TMPDIR: temp, TEMP: temp, TMP: temp };
    const added = cli(['verify', '--root', box.project, 'add', 'count-rules', '--kind', 'invariant', '--property', 'count doubles the number it is given', '--covers', 'lib/count.mjs', '--command', 'node verify/count.check.mjs', '--level', 'sampled'], { cwd: box.project, env });
    assert.equal(added.code, 0, added.err);
    const edits = path.join(box.dir, 'edits.json');
    fs.writeFileSync(edits, JSON.stringify([{ file: 'lib/count.mjs', find: 'n * 2', replace: 'n * 3', why: 'a defect that takes a long time' }]));
    const child = spawn(process.execPath, [BIN, 'verify', '--root', box.project, 'mutate', 'count-rules', '--edits', edits, '--timeout', '120', '--json'], { cwd: box.project, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const ended = new Promise((resolve) => child.on('close', (code, by) => resolve({ code, by })));
    const pids = () => (fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number) : []);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let waited = 0; pids().length < 3 && waited < 120000; waited += 100) await sleep(100);
    assert.equal(pids().length, 3, `${signal}: the check ran as it is, then with the defect, and started its helper`);
    child.kill(signal);
    const result = await ended;
    assert.deepEqual([result.code, result.by], [130, null], `${signal} ends the run with 130, the exit code of an interrupt`);
    for (const pid of pids()) {
      let alive = true;
      for (let waited = 0; alive && waited < 5000; waited += 100) {
        try { process.kill(pid, 0); await sleep(100); } catch (error) { alive = error.code !== 'ESRCH'; }
      }
      assert.equal(alive, false, `${signal}: process ${pid} is gone`);
    }
    assert.deepEqual(fs.readdirSync(temp), [], `${signal}: no copy is left in the temp folder`);
    box.cleanup();
  }
});

test('a measure that cannot be made says why in a word the callers read: the check is red, or there is no code to edit', async () => {
  const red = toy({ check: "console.log('FAIL  pay. it is red as it is');\nprocess.exitCode = 1;\n" });
  const rowOf = ({ box }) => readLedger(box.project)[0];
  const listening = () => [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
  const before = listening();
  const asRed = await measure(red.box.project, rowOf(red), { timeoutSec: 60 });
  assert.equal(asRed.reason, 'red');
  assert.deepEqual(listening(), before, 'a measure that ends, a refusal too, takes back the two listeners it put on the signals, and does not add one to every call');
  assert.match(asRed.errors[0], /^the check is red on the code as it is/);
  red.box.cleanup();
  const none = toy({ covers: 'verify/pay.check.mjs' });
  const noCode = await measure(none.box.project, rowOf(none), {});
  assert.equal(noCode.reason, 'no-code');
  assert.match(noCode.errors[0], /covers no JavaScript or TypeScript code outside tests and verify\//);
  none.box.cleanup();
  const hand = toy();
  fs.writeFileSync(path.join(hand.box.dir, 'edits.json'), JSON.stringify([{ file: 'lib/pay.mjs', find: 'no such text anywhere', replace: 'x' }]));
  assert.match((await measure(hand.box.project, rowOf(hand), { editsFile: path.join(hand.box.dir, 'edits.json') })).errors[0], /the text to find is not in lib\/pay\.mjs/);
  hand.box.cleanup();
});

test('a list of edits for any file runs each one: a changed rule is killed, a harmless one survives, and one that breaks the syntax is not run', () => {
  const box = sandbox();
  const temp = path.join(box.dir, 'temp');
  fs.mkdirSync(temp);
  write(path.join(box.project, 'rules', 'limit.txt'), '# the most one order may hold\nlimit=3\n');
  write(path.join(box.project, 'lib', 'limit.mjs'), "import fs from 'node:fs';\nexport const limit = () => Number(/limit=(\\d+)/.exec(fs.readFileSync(new URL('../rules/limit.txt', import.meta.url), 'utf8'))[1]);\n");
  write(path.join(box.project, 'verify', 'limit.check.mjs'), "import { limit } from '../lib/limit.mjs';\nconsole.log(limit() === 3 ? 'pass  limit' : 'FAIL  limit. got ' + limit());\nprocess.exitCode = limit() === 3 ? 0 : 1;\n");
  const env = { ...box.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  const verify = (...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env });
  assert.equal(verify('add', 'limit', '--kind', 'invariant', '--property', 'An order holds at most three', '--covers', 'rules,lib/limit.mjs', '--command', 'node verify/limit.check.mjs', '--level', 'sampled').code, 0);
  const edits = (list) => { const file = path.join(box.dir, 'edits.json'); fs.writeFileSync(file, JSON.stringify(list)); return file; };

  const result = verify('mutate', 'limit', '--edits', edits([
    { file: 'rules/limit.txt', find: 'limit=3', replace: 'limit=4', why: 'the rule moved' },
    { file: 'rules/limit.txt', find: 'the most one order may hold', replace: 'the most an order holds', why: 'a comment reworded' },
    { file: 'lib/limit.mjs', find: 'export const limit =', replace: 'export const limit ==', why: 'a typo that breaks the file' },
  ]), '--timeout', '30', '--json');
  assert.equal(result.code, 0, result.err + result.out);
  const json = JSON.parse(result.out);
  assert.deepEqual([json.planted, json.killed, json.survived, json.invalid], [3, 1, 1, 1]);
  assert.equal(json.edits, true);
  assert.deepEqual(json.defects.map((defect) => [defect.label, defect.status]), [['edit: the rule moved', 'killed'], ['edit: a comment reworded', 'survived'], ['edit: a typo that breaks the file', 'invalid']]);
  assert.match(json.defects[2].how, /SyntaxError|Unexpected token/);
  assert.match(fs.readFileSync(path.join(box.project, 'rules', 'limit.txt'), 'utf8'), /^# the most one order may hold\nlimit=3\n$/, 'the project file is as it was');
  assert.deepEqual(fs.readdirSync(temp), []);

  const text = verify('mutate', 'limit', '--edits', edits([{ file: 'rules/limit.txt', find: 'limit=3', replace: 'limit=2', why: 'lower' }]), '--timeout', '30');
  assert.equal(text.code, 0, text.err);
  assert.match(text.out, /^planted 1 edits from the list you wrote\.$/m);
  assert.match(text.out, /^files rules\/limit\.txt$/m);
  box.cleanup();
});

test('a failing run the tool made is tied to the row command and to a digest, and one typed by hand still counts but is named', () => {
  const { box, verify, run } = toy();
  assert.equal(run().code, 0);
  const redFile = path.join(box.project, 'verify', 'red', 'pay-rules.txt');
  const mutate = (...extra) => verify('mutate', 'pay-rules', '--lines', '2-3', '--jobs', '3', '--timeout', '60', ...extra);

  write(redFile, RED_BY_HAND);
  const hand = verify('status');
  assert.equal(hand.code, 0, hand.out);
  assert.match(hand.out, /^holds +pay-rules/m);
  assert.match(hand.out, /^note {2}1 of 1 holding property rests on a failing run typed by hand, which nothing can tell from a real one: pay-rules\. 100x verify mutate <id> --replace-red replaces it with a failing run the tool made\.$/m);
  const warnings = checkLedger(box.project).warnings.filter((line) => /typed by hand/.test(line));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^1 property holds on a failing run typed by hand, which nothing can tell from a real one: pay-rules\. 100x verify mutate <id> --replace-red/);

  const kept = mutate();
  assert.equal(kept.code, 0, kept.err);
  assert.match(kept.out, /verify\/red\/pay-rules\.txt holds a failing run typed by hand and was kept\. Add --replace-red to replace it/);
  assert.equal(fs.readFileSync(redFile, 'utf8'), RED_BY_HAND, 'a person\'s file is not overwritten unless they say so');
  assert.match(fs.readFileSync(path.join(box.project, 'verify', 'mutation', 'pay-rules.txt'), 'utf8'), /every defect/, 'the report is written either way');

  const replaced = mutate('--replace-red');
  assert.equal(replaced.code, 0, replaced.err);
  assert.match(replaced.out, /verify\/red\/pay-rules\.txt now holds the first defect caught, made by this command for this command/);
  assert.ok(fs.readFileSync(redFile, 'utf8').startsWith('# made by 100x verify mutate\n'));
  assert.doesNotMatch(verify('status').out, /typed by hand/);
  assert.deepEqual(checkLedger(box.project).warnings.filter((line) => /typed by hand/.test(line)), []);

  const made = fs.readFileSync(redFile, 'utf8');
  fs.writeFileSync(redFile, made.replace(/(\nFAIL {2}pay-rules\. )/, '$1(edited) '));
  const edited = verify('status');
  assert.equal(edited.code, 1);
  assert.match(edited.out, /^unproven +pay-rules.*verify\/red\/pay-rules\.txt was changed after 100x verify mutate wrote it, so its digest does not match\. Run 100x verify mutate pay-rules again/m);

  fs.writeFileSync(redFile, made);
  assert.match(verify('status').out, /^holds/m);
  assert.equal(verify('amend', 'pay-rules', '--evidence', 'the command now runs with a flag, commit abc1234', '--command', 'node verify/pay.check.mjs --quiet').code, 0);
  assert.equal(verify('run').code, 0);
  const other = verify('status');
  assert.equal(other.code, 1);
  assert.match(other.out, /^unproven +pay-rules.*was made for another command \(node verify\/pay\.check\.mjs\), so it does not show this check failing\. Run 100x verify mutate pay-rules again/m);

  fs.writeFileSync(redFile, made.split('\n').slice(0, 3).join('\n') + '\n');
  assert.match(verify('status').out, /^unproven +pay-rules.*says 100x verify mutate made it, and its header is cut short/m);
  box.cleanup();
});

test('a failing run is a header and a body, the digest covers the body, and a run counts as passing only when it exits 0 with no FAIL line', () => {
  const body = 'FAIL  a. it broke\nsecond line\n';
  const text = redRun({ command: 'node  check.mjs', defect: 'lib/a.mjs:3\ncompare: < becomes <=', exit: 1, body });
  assert.match(text, /^# made by 100x verify mutate\n# command: node check\.mjs\n# defect: lib\/a\.mjs:3 compare: < becomes <=\n# exit: 1\n# digest: [0-9a-f]{16}\nFAIL {2}a\. it broke\nsecond line\n$/, 'each header field is one line');
  const read = readRedRun(text);
  assert.deepEqual([read.by, read.intact, read.command, read.body], ['tool', true, 'node check.mjs', body]);
  assert.equal(read.digest, bodyDigest(body));
  assert.equal(readRedRun(text.replace('second', 'other')).intact, false);
  assert.equal(readRedRun(text.replaceAll('\n', '\r\n')).intact, true, 'a checkout that changes the line ends does not break the digest');
  assert.deepEqual(readRedRun('FAIL  by hand\n'), { by: 'hand', body: 'FAIL  by hand\n' });
  assert.equal(readRedRun('# made by 100x verify mutate\n# command: x\n').broken, 'its header is cut short');

  const row = { level: 'sampled' };
  assert.deepEqual(verdictOf(row, { status: 0, output: 'pass  a. ok' }), { ok: true, note: 'exit 0' });
  assert.deepEqual(verdictOf(row, { status: 1 }), { ok: false, note: 'exit 1' });
  assert.deepEqual(verdictOf(row, { status: 0, timedOut: true, seconds: 8 }), { ok: false, note: 'timed out after 8 s' });
  assert.equal(verdictOf(row, { status: 0, output: 'pass a\nFAIL  b. no' }).note, 'exit 0 but the output has a FAIL line');
  assert.match(verdictOf({ level: 'exhaustive' }, { status: 0, output: 'BOUNDED. stopped' }).note, /the ledger says exhaustive but the checker reported BOUNDED/);
  assert.equal(verdictOf(row, { status: 0, output: 'BOUNDED. stopped' }).ok, true, 'a level that does not claim exhaustive is not refused for being bounded');

  // What redProof answers for each file a row can have next to it.
  const box = sandbox();
  const red = path.join(box.project, 'verify', 'red');
  const ask = (named) => redProof(box.project, 'a', named, 'node  check.mjs');
  assert.deepEqual(ask(), { ok: false, why: 'no failing run in verify/red/a.txt. Run 100x verify mutate a to plant defects and keep the first one the check catches, or seed one defect in a throwaway copy of the covered code, run the check, and save the failing output there' });
  write(path.join(red, 'a.txt'), text);
  assert.deepEqual(ask(), { ok: true, by: 'tool' }, 'a run the tool made for this command, whole, with a FAIL line');
  write(path.join(red, 'a.txt'), redRun({ command: 'node check.mjs', defect: 'x', exit: 1, body: 'pass  a. nothing failed\n' }));
  assert.deepEqual(ask(), { ok: false, why: 'verify/red/a.txt has no FAIL line, so it does not show the check failing' }, 'a run the tool made is no proof when the check did not fail in it');
  write(path.join(red, 'a.txt'), 'it broke somehow\n');
  assert.deepEqual(ask(), { ok: false, why: 'verify/red/a.txt has no FAIL line, so it does not show the check failing' }, 'and neither is one typed by hand');
  write(path.join(red, 'a.txt'), 'FAIL  a. typed by hand\n');
  assert.deepEqual(ask(), { ok: true, by: 'hand' });
  write(path.join(red, 'other.txt'), text);
  assert.deepEqual(ask('verify/red/other.txt'), { ok: true, by: 'tool' }, 'a row can name another file for its failing run');
  assert.equal(ask('../a.txt').by, 'hand', 'a name that leaves the project is not followed: the default file is read');
  assert.equal(ask(path.join(box.dir, 'other.txt')).by, 'hand', 'and neither is a path that starts at the root of the disk');
  box.cleanup();
});

test('no script in assets starts a process, so the measure is a command of the tool and an agent never copies the power to run code into a project', () => {
  const folder = path.join(ROOT, 'skills', '100x', 'assets');
  const found = fs.readdirSync(folder).filter((name) => /\.(?:mjs|js|cjs)$/.test(name) && /\bchild_process\b|(?<![.\w])(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(/.test(fs.readFileSync(path.join(folder, name), 'utf8')));
  assert.deepEqual(found, []);
});

test('the help of 100x verify shows its examples on the first screen, and each one uses only a command and options that the usage lines name', () => {
  const help = cli(['verify', '--help']);
  assert.equal(help.code, 0, help.err);
  const [usage, rest] = help.out.split('\nExamples\n');
  assert.ok(rest, 'the help has an Examples block');
  assert.ok(help.out.split('\n').indexOf('Examples') < 24, 'a reader sees the examples without scrolling: they follow the usage lines');
  assert.ok(!usage.includes('mutate plants'), 'nothing but the usage lines comes before them');
  const examples = rest.split('\n\n')[0].split('\n').map((line) => line.trim()).filter(Boolean);
  assert.ok(examples.length >= 5, `${examples.length} examples`);
  for (const line of examples) {
    const [command] = line.split(/ {2,}/);
    const [, , sub, ...words] = command.split(' ');
    assert.match(usage, new RegExp(`^100x verify ${sub}(?: |$)`, 'm'), `${line}: the usage lines name 100x verify ${sub}`);
    // The whole option, not the front of a longer one: --line is not named by a usage line that holds --lines.
    for (const flag of words.filter((word) => word.startsWith('--'))) assert.ok(new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(usage), `${line}: the help names ${flag}`);
    assert.match(line, / {2,}\S/, `${line}: says what it does`);
  }
});
