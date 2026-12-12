import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { groupRows, needsWork, reportAll } from '../lib/mutate-all.mjs';
import { readRedRun } from '../lib/verify.mjs';
import { cli, sandbox, write } from './helpers.mjs';
import { CHECK, PAY, RED_BY_HAND, toy, tree } from './fixtures/toy-pay.mjs';

// 100x verify mutate --all: every property of the ledger, one report. Rows with the same command, the same covered code and the same level are one run.
const TAG = "export function tag(name) {\n  if (typeof name !== 'string' || name.length === 0) throw new Error('a tag needs a name');\n  return '#' + name.toLowerCase();\n}\n";
const TAG_CHECK = [
  "import { tag } from '../lib/tag.mjs';",
  'const fails = [];',
  "if (tag('Ab') !== '#ab') fails.push('FAIL  lower case');",
  "for (const bad of ['', 3, null]) { try { tag(bad); fails.push('FAIL  refuses ' + String(bad)); } catch { /* refused */ } }",
  "console.log(fails.length ? fails.join('\\n') : 'pass  tag');",
  'process.exitCode = fails.length ? 1 : 0;',
  '',
].join('\n');
const PAY_COMMAND = 'node verify/pay.check.mjs';

// A ledger of seven rows: two that share one run (pay), one of its own (tag), one with nothing in JavaScript to edit (notes), one whose check is red as it is
// (broken), and a waived file. Nothing has been run, which a measure does not need.
function many() {
  const box = sandbox();
  const put = (name, text) => write(path.join(box.project, name), text);
  put('lib/pay.mjs', PAY);
  put('verify/pay.check.mjs', CHECK);
  put('lib/tag.mjs', TAG);
  put('verify/tag.check.mjs', TAG_CHECK);
  put('docs/notes.md', '# notes\n');
  put('docs/waived.md', '# nothing to check\n');
  put('verify/notes.check.mjs', "console.log('pass  notes');\n");
  put('verify/broken.check.mjs', "console.log('FAIL  broken. it never passes');\nprocess.exitCode = 1;\n");
  const verify = (...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env: box.env });
  const add = (id, covers, command) => {
    const added = verify('add', id, '--kind', 'invariant', '--property', `${id} holds`, '--covers', covers, '--command', command, '--level', 'sampled');
    assert.equal(added.code, 0, added.err);
  };
  add('pay-rules', 'lib/pay.mjs,verify/pay.check.mjs', PAY_COMMAND);
  add('pay-whole', 'verify/pay.check.mjs,lib/pay.mjs', PAY_COMMAND);
  add('tag-rule', 'lib/tag.mjs,verify/tag.check.mjs', 'node verify/tag.check.mjs');
  add('notes-rule', 'docs/notes.md,verify/notes.check.mjs', 'node verify/notes.check.mjs');
  add('broken-rule', 'lib/pay.mjs,verify/broken.check.mjs', 'node verify/broken.check.mjs');
  assert.equal(verify('waive', 'docs/waived.md', '--why', 'a page of prose, with no rule to check').code, 0);
  return { box, verify };
}
const lines = (text, pattern) => text.split('\n').filter((line) => pattern.test(line));
const evidence = (name) => name === 'verify/history.tsv' || name.startsWith('verify/mutation') || name.startsWith('verify/red');

test('properties with the same command, the same covered code and the same level are one run, whatever order the code is listed in, and a waived property or one with no command is left out', () => {
  const rows = [
    { id: 'a', kind: 'invariant', command: 'node x.mjs', covers: 'lib/b.mjs,lib/a.mjs', level: 'sampled' },
    { id: 'b', kind: 'state', command: ' node x.mjs ', covers: './lib/a.mjs,lib/b.mjs', level: 'sampled' },
    { id: 'c', kind: 'invariant', command: 'node x.mjs', covers: 'lib/a.mjs', level: 'sampled' },
    { id: 'd', kind: 'invariant', command: 'node y.mjs', covers: 'lib/a.mjs,lib/b.mjs', level: 'sampled' },
    { id: 'e', kind: 'waived', command: 'node x.mjs', covers: 'lib/a.mjs,lib/b.mjs', level: 'sampled' },
    { id: 'f', kind: 'invariant', command: '', covers: 'lib/a.mjs', level: 'sampled' },
    // The level says what counts as a failing run: at exhaustive a BOUNDED answer fails the property, and at sampled it does not. One run would judge
    // the defects of the one by the level of the other.
    { id: 'g', kind: 'invariant', command: 'node x.mjs', covers: 'lib/a.mjs,lib/b.mjs', level: 'exhaustive' },
    { id: 'h', kind: 'invariant', command: 'node x.mjs', covers: 'lib/b.mjs,lib/a.mjs', level: 'exhaustive' },
  ];
  assert.deepEqual(groupRows(rows).map((group) => group.map((row) => row.id)), [['a', 'b'], ['c'], ['d'], ['g', 'h']]);
});

test('a check that only passes because defects ran out of time is listed by the score without them, shown with both, and does not meet a floor by hanging', () => {
  const result = (id, killed, survived, timedOut) => ({
    errors: [], id, command: 'node x.mjs', files: ['lib/a.mjs'], lines: null, seed: 1, max: 300, edits: false,
    possible: killed + survived, planted: killed + survived, killed, survived, invalid: 0, timedOut,
    score: killed + survived ? killed / (killed + survived) : null,
    scoreWithoutTimeouts: killed + survived ? (killed - timedOut) / (killed + survived) : null,
    results: [],
  });
  const row = (id) => ({ id, command: 'node x.mjs' });
  const all = (...runs) => ({ runs: runs.map(([id, ...counts]) => ({ rows: [row(id)], result: result(id, ...counts) })), waived: [], total: runs.length });
  const mixed = all(['steady', 9, 1, 0], ['hangs', 10, 0, 8]);

  const text = reportAll(mixed);
  const table = lines(text, /^ *\d+(\.\d)?%.* (hangs|steady)$/);
  assert.equal(table.length, 2, text);
  assert.match(table[0], /^ *100% \(20% without 8 that ran out of time\) +10 +0 +10 +hangs$/, 'the check that only hangs is first although it scores 100%, and the table says why');
  assert.match(table[1], /^ *90% +9 +1 +10 +steady$/, 'a run with no timeout shows its score and nothing else');
  assert.match(text, /^score {5}10 of 10 caught of the defects that ran, 100%\. Without the 8 that only ran out of time: 2 of 10, 20%\.$/m, 'the run itself says it too');

  const noScore = lines(reportAll(all(['nothing', 0, 0, 0], ['steady', 9, 1, 0])), /^ *(none|\d+(\.\d)?%).* (nothing|steady)$/);
  assert.equal(noScore.length, 2, noScore.join('\n'));
  assert.match(noScore[0], /^ *90% +9 +1 +10 +steady$/, 'a run with a score comes before one with none');
  assert.match(noScore[1], /^ *none +0 +0 +0 +nothing$/, 'a run in which no defect reached the check has no score, and says so in a word');

  assert.equal(needsWork(mixed, 15), false, 'both are over 15 without the timeouts');
  assert.equal(needsWork(mixed, 30), true, 'the one that hangs is at 20 without them, which is under 30 though it scores 100');
  assert.equal(needsWork(mixed, null), false, 'with no floor only a red check asks for work');
  assert.equal(needsWork(all(['steady', 9, 1, 0]), 90), false, 'a score at the floor meets it');
  assert.equal(needsWork(all(['steady', 9, 1, 0]), 91), true);
  assert.equal(needsWork(all(['nothing', 0, 0, 0]), 100), false, 'a run in which no defect reached the check misses no floor');
  const red = { runs: [{ rows: [row('red')], result: { errors: ['the check is red'], reason: 'red' } }], waived: [], total: 1 };
  assert.equal(needsWork(red), true, 'a check that is red as it stands asks for work with no floor');
  const bare = { runs: [{ rows: [row('notes')], result: { errors: ['no code to edit'], reason: 'no-code' } }], waived: [], total: 1 };
  assert.equal(needsWork(bare, 100), false, 'a property with no code to edit does not');
});

test('--all measures every property, runs each command once, keeps the numbers of mutate on one row, says what it could not measure, and gives each property of a shared run its own report, history line and failing run', () => {
  const { box, verify } = many();
  const before = tree(box.project);
  const result = verify('mutate', '--all', '--jobs', '3', '--timeout', '60', '--json');
  assert.equal(result.code, 1, 'a check that is red as it stands is work to do, and the exit code says so');
  const json = JSON.parse(result.out);
  assert.equal(json.properties, 6);
  assert.equal(json.waived.length, 1);
  assert.match(json.waived[0], /^waived-/);
  assert.deepEqual(json.runs.map((run) => run.rows), [['pay-rules', 'pay-whole'], ['tag-rule'], ['notes-rule'], ['broken-rule']]);
  const [pay, tag, notes, broken] = json.runs;
  assert.deepEqual([pay.planted, pay.killed, pay.survived, pay.invalid], [25, 21, 4, 0], 'the same numbers as mutate on one row of the toy project');
  assert.ok(tag.planted > 5 && tag.killed + tag.survived + tag.invalid === tag.planted, 'every defect planted reaches a result');
  assert.equal(pay.defects.length, 25);
  assert.match(notes.notMeasured, /^notes-rule covers no JavaScript or TypeScript code outside tests and verify\//);
  assert.equal(notes.reason, 'no-code');
  assert.match(broken.notMeasured, /^the check is red on the code as it is \(exit 1\), so there is nothing to measure against\. Fix it first: 100x verify run broken-rule\./);
  assert.equal(broken.reason, 'red');
  assert.deepEqual(json.written.slice().sort(), [
    'verify/mutation/_all.txt', 'verify/mutation/pay-rules.txt', 'verify/mutation/pay-whole.txt', 'verify/mutation/tag-rule.txt',
    'verify/red/pay-rules.txt', 'verify/red/pay-whole.txt', 'verify/red/tag-rule.txt',
  ]);
  assert.equal(json.written.at(-1), 'verify/mutation/_all.txt', 'the whole report is the last file written');
  assert.deepEqual(json.typedByHand, []);

  const after = tree(box.project);
  for (const name of Object.keys(before)) if (!evidence(name)) assert.equal(after[name], before[name], `${name} is as it was`);
  assert.deepEqual(Object.keys(after).filter((name) => !(name in before)).sort(), ['verify/mutation/', 'verify/mutation/_all.txt', 'verify/mutation/pay-rules.txt', 'verify/mutation/pay-whole.txt', 'verify/mutation/tag-rule.txt', 'verify/red/', 'verify/red/pay-rules.txt', 'verify/red/pay-whole.txt', 'verify/red/tag-rule.txt']);
  const first = fs.readFileSync(path.join(box.project, 'verify', 'mutation', 'pay-rules.txt'), 'utf8');
  const second = fs.readFileSync(path.join(box.project, 'verify', 'mutation', 'pay-whole.txt'), 'utf8');
  assert.match(first, /^\$ node verify\/pay\.check\.mjs\nmutate pay-rules/);
  assert.match(first, /\nevery defect\n/);
  assert.match(second, /^\$ node verify\/pay\.check\.mjs\nmutate pay-whole\nmeasured together with pay-rules, which has the same command and covers the same code\. The full report is in verify\/mutation\/pay-rules\.txt\.\n/);
  assert.match(second, /^killed {4}21\./m);
  assert.doesNotMatch(second, /every defect/, 'the second property does not repeat the whole list');

  const proofs = ['pay-rules', 'pay-whole'].map((id) => readRedRun(fs.readFileSync(path.join(box.project, 'verify', 'red', `${id}.txt`), 'utf8')));
  for (const proof of proofs) assert.deepEqual([proof.by, proof.intact, proof.command], ['tool', true, PAY_COMMAND]);
  assert.equal(proofs[0].defect, proofs[1].defect, 'the same defect is the first one caught for both');
  for (const id of ['pay-rules', 'pay-whole', 'tag-rule']) assert.match(verify('history', id).out, new RegExp(` {2}${id} {2}mutate {2}`));
  assert.match(verify('history', 'pay-whole').out, /killed 21, survived 4, invalid 0\. 25 planted\. Report in verify\/mutation\/pay-whole\.txt/);

  for (const id of ['pay-rules', 'pay-whole']) assert.equal(verify('run', id).code, 0);
  const status = verify('status');
  assert.match(status.out, /^holds +pay-rules/m);
  assert.match(status.out, /^holds +pay-whole/m);
  assert.doesNotMatch(status.out, /typed by hand/, 'both rest on a failing run the tool made');

  box.cleanup();
});

test('the one report lists the weakest check first, every survivor, what was not measured and why, and the limits once, and is the file it says it is', () => {
  const { box, verify } = many();
  const result = verify('mutate', '--all', '--jobs', '3', '--timeout', '60');
  assert.equal(result.code, 1);
  const out = result.out;
  assert.deepEqual(lines(out.slice(0, out.indexOf('mutate --all')), /^\$ /), ['$ node verify/pay.check.mjs', '$ node verify/tag.check.mjs', '$ node verify/broken.check.mjs'], 'each command is named as it is about to run, and one that never runs is not named');
  assert.match(out, /^mutate --all$/m);
  assert.match(out, /^3 of 6 properties measured in 2 runs\. Properties with the same command, the same covered code and the same level are one run\.$/m);
  assert.match(out, /^1 waived property has no code to measure\.$/m);
  assert.match(out, /^2 properties were not measured\. Each is listed below with the reason\.$/m);
  assert.match(result.err, /^measuring 1 of 4: pay-rules, pay-whole$/m);
  assert.match(result.err, /^measuring 2 of 4: tag-rule$/m);
  assert.match(result.err, /^measuring 4 of 4: broken-rule$/m, 'the progress counts every group it tries, and the report counts the runs it measured');

  const table = lines(out, /^ *\S+ +\d+ +\d+ +\d+ +[a-z]/);
  assert.equal(table.length, 2, table.join('\n'));
  const scores = table.map((line) => Number.parseFloat(line.trim()));
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b), 'from the weakest check to the strongest');
  assert.match(out, /^ *score +killed +survived +planted +properties$/m);
  assert.match(out, /^ *84% +21 +4 +25 +pay-rules, pay-whole$/m);
  assert.match(out, /^run \d of 2\. 2 properties: pay-rules, pay-whole$/m);
  assert.match(out, /^run \d of 2\. 1 property: tag-rule$/m);
  assert.equal(lines(out, /^ {2}lib\/pay\.mjs:\d+ {2}/).length, 4, 'each survivor of the pay run is listed once, with its line');
  assert.match(out, /^not measured$/m);
  assert.match(out, /^ {2}notes-rule\. notes-rule covers no JavaScript or TypeScript code/m);
  assert.match(out, /^ {2}broken-rule\. the check is red on the code as it is \(exit 1\), so there is nothing to measure against\. Fix it first: 100x verify run broken-rule\.$/m);
  assert.equal(lines(out, /^What this cannot show\./).length, 1, 'the limits are said once, at the end');
  assert.match(out, /^next\. Read the survivors, the weakest check first\. For each one that is a gap in the check, add a case that fails with that defect in, then run this again\. --min <percent> makes a score under it exit 1\.$/m);
  assert.equal(lines(out, /^next\. /).length, 1, 'the next step is said once for the whole report, and not under each run');
  assert.match(out, /^A property with no code to edit is measured on its own: 100x verify mutate <property> --edits <file>\. --all takes no --edits and no --file\.$/m, 'the way out for a property with no code to edit is named');
  assert.doesNotMatch(out, /^\s*\d+ of \d+ defects run/m, 'the progress lines go to stderr and not into the report');
  assert.match(out, /\n\nThe whole report is in verify\/mutation\/_all\.txt\.\n$/);

  const file = fs.readFileSync(path.join(box.project, 'verify', 'mutation', '_all.txt'), 'utf8');
  assert.equal(file, out.slice(out.indexOf('mutate --all'), out.indexOf('\n\nThe whole report is in')) + '\n', 'the file is the report, without the command lines that came before it');
  box.cleanup();
});

test('--min asks for work when a run scores under it, and a failing run typed by hand is kept and named unless --replace-red is given', () => {
  const { box, verify } = toy();
  assert.equal(verify('add', 'pay-whole', '--kind', 'invariant', '--property', 'pay-whole holds', '--covers', 'lib/pay.mjs,verify/pay.check.mjs', '--command', PAY_COMMAND, '--level', 'sampled').code, 0);
  write(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), RED_BY_HAND);
  const all = (...args) => verify('mutate', '--all', '--jobs', '3', '--timeout', '60', ...args);

  const lax = all('--min', '80', '--json');
  assert.equal(lax.code, 0, lax.err + lax.out);
  const json = JSON.parse(lax.out);
  assert.deepEqual(json.typedByHand, ['pay-rules']);
  assert.equal(fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8'), RED_BY_HAND, 'a person\'s file is not overwritten unless they say so');
  assert.equal(readRedRun(fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-whole.txt'), 'utf8')).by, 'tool');

  const strict = all('--min', '100');
  assert.equal(strict.code, 1, '84 is under 100');
  assert.match(strict.out, /^1 failing run typed by hand was kept: pay-rules\. Add --replace-red to replace them with the first defect each run caught\.$/m);

  const replaced = all('--replace-red', '--json');
  assert.equal(replaced.code, 0, replaced.err);
  assert.deepEqual(JSON.parse(replaced.out).typedByHand, []);
  assert.equal(readRedRun(fs.readFileSync(path.join(box.project, 'verify', 'red', 'pay-rules.txt'), 'utf8')).by, 'tool');
  box.cleanup();
});

test('--all takes no property and none of the options that name one place, and a ledger with nothing to measure is said so', () => {
  const { box, verify } = many();
  const before = tree(box.project);
  const refuse = (args) => {
    const result = verify('mutate', ...args);
    assert.equal(result.code, 1, args.join(' '));
    assert.match(result.err, /--all measures every property as the ledger covers it, so it takes no property id and none of --file, --lines, --edits and --keep\. To use them, name one property: 100x verify mutate <id> --lines 3-9\./, args.join(' '));
  };
  refuse(['pay-rules', '--all']);
  refuse(['--all', '--file', 'lib/pay.mjs']);
  refuse(['--all', '--lines', '1-3']);
  refuse(['--all', '--edits', 'x.json']);
  refuse(['--all', '--keep']);
  assert.match(verify('mutate').err, /Usage: 100x verify mutate <id>/);
  assert.match(verify('mutate', '--all', '--max', '0').err, /--max must be a whole number from 1/);
  assert.deepEqual(tree(box.project), before, 'nothing is written when nothing was measured');

  const empty = sandbox();
  write(path.join(empty.project, 'README.md'), '# prose\n');
  const waive = cli(['verify', '--root', empty.project, 'waive', 'README.md', '--why', 'prose with no rule to check'], { cwd: empty.project, env: empty.env });
  assert.equal(waive.code, 0, waive.err);
  const none = cli(['verify', '--root', empty.project, 'mutate', '--all'], { cwd: empty.project, env: empty.env });
  assert.equal(none.code, 1);
  assert.match(none.err, /the ledger holds no property with a command to measure\. Add one with 100x verify add\./);
  box.cleanup();
  empty.cleanup();
});
