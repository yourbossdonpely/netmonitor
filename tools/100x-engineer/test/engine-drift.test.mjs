import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { CHANGES, drift, driftNote, engineVersion, shippedEngineFile } from '../lib/engine-drift.mjs';
import { cli, ROOT, sandbox, write } from './helpers.mjs';

// 100x verify status says when a check file carries an older engine than the skill ships.
const SHIPPED = fs.readFileSync(shippedEngineFile(), 'utf8');
const OLD = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'property-checker-0.1.4.mjs.txt'), 'utf8');
const SHIPPED_VERSION = Number(/^const ENGINE_VERSION = (\d+);/m.exec(SHIPPED)[1]);

// A project whose rows each cover or run the files named, with every check file a copy of the engine in the given text.
function project(files, rows) {
  const box = sandbox();
  for (const [name, text] of Object.entries(files)) write(path.join(box.project, name), text);
  const verify = (...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env: box.env });
  for (const row of rows) {
    const added = verify('add', row.id, '--kind', 'invariant', '--property', row.id + ' holds', '--covers', row.covers, '--command', row.command, '--level', 'exhaustive');
    assert.equal(added.code, 0, added.err);
  }
  return { box, verify };
}
const noteOf = (out) => out.split('\n').filter((line) => /older engine|^ {2}\S+ {2}engine \d|^Engine \d/.test(line)).join('\n');

test('the version of an engine is the number below its line, one for a copy made before there was a number, and none for a file with no engine', () => {
  assert.equal(engineVersion(SHIPPED), SHIPPED_VERSION);
  assert.equal(engineVersion(OLD), 1, 'the 0.1.4 file has the ENGINE line and no number');
  assert.equal(engineVersion('export const x = 1;\n'), null);
  assert.equal(engineVersion('// the engine is below the line that says ENGINE\nconst ENGINE_VERSION = 7;\n'), null, 'a mention of the line is not the line');
  assert.equal(engineVersion('const ENGINE_VERSION = 9;\n// ---- ENGINE. No need to edit below this line. ----\nconst x = 1;\n'), 1, 'a number above the line belongs to the model, not to the engine');
  assert.equal(engineVersion('// ---- ENGINE. below\r\nconst ENGINE_VERSION = 4;\r\n'), 4, 'a copy saved with Windows line ends is read');
});

test('every version of the engine from 2 to the one shipped has a sentence that says what it added', () => {
  for (let version = 2; version <= SHIPPED_VERSION; version += 1) assert.ok(CHANGES[version]?.length > 20, `ENGINE_VERSION is ${SHIPPED_VERSION}, and engine ${version} has no sentence in CHANGES of lib/engine-drift.mjs`);
});

test('status names a check file with an older engine, with the rows that use it, and a file the command runs counts as well as a file the row covers', () => {
  const { verify } = project(
    { 'lib/x.mjs': 'export const x = 1;\n', 'verify/old.check.mjs': OLD, 'verify/fresh.check.mjs': SHIPPED, 'verify/by-command.check.mjs': OLD, 'verify/waived.check.mjs': OLD },
    [
      { id: 'old-rule', covers: 'lib/x.mjs,verify/old.check.mjs', command: 'node verify/old.check.mjs' },
      { id: 'old-twin', covers: 'verify/old.check.mjs', command: 'node verify/old.check.mjs' },
      { id: 'fresh-rule', covers: 'verify/fresh.check.mjs', command: 'node verify/fresh.check.mjs' },
      { id: 'command-rule', covers: 'lib/x.mjs', command: 'node ./verify/by-command.check.mjs --quiet' },
    ],
  );
  assert.equal(verify('waive', 'verify/waived.check.mjs', '--why', 'a copy of the engine with no property to write').code, 0);
  const status = verify('status');
  const said = noteOf(status.out);
  assert.match(said, new RegExp(`note  2 check files carry an older engine than the skill's property checker, which is engine ${SHIPPED_VERSION}\\.`));
  assert.match(said, /^ {2}verify\/by-command\.check\.mjs {2}engine 1 {2}used by command-rule$/m);
  assert.match(said, /^ {2}verify\/old\.check\.mjs {2}engine 1 {2}used by old-rule, old-twin$/m);
  assert.doesNotMatch(status.out, /fresh\.check\.mjs {2}engine/, 'a copy as new as the skill is not named');
  assert.doesNotMatch(status.out, /waived\.check\.mjs {2}engine/, 'a waived file has no property that runs on it');
  assert.match(status.out, /Engine 2 adds refusal styles \(refuses\), values:<step>, pinned:<step>, a way out that is a sentence, a limit on the states a missing guard opens, and a progress line for a long run\. To get them, copy/, 'it says what the newer engine adds');
  assert.match(status.out, /A big model can take minutes, and the progress lines on stderr say it is still going/, 'and that a long run is not a hang');
  assert.match(status.out, /copy everything below the line that says ENGINE from skills\/100x\/assets\/property-checker\.mjs/, 'and what to do');
});

test('it says nothing when every check file has the engine the skill ships, or has no engine', () => {
  const { box, verify } = project(
    { 'lib/x.mjs': 'export const x = 1;\n', 'verify/fresh.check.mjs': SHIPPED, 'verify/plain.check.mjs': 'console.log("pass");\n' },
    [{ id: 'fresh-rule', covers: 'verify/fresh.check.mjs', command: 'node verify/fresh.check.mjs' }, { id: 'plain-rule', covers: 'lib/x.mjs,verify/plain.check.mjs', command: 'node verify/plain.check.mjs' }],
  );
  const status = verify('status');
  assert.doesNotMatch(status.out, /older engine/);
  assert.deepEqual(drift(box.project, []).older, [], 'a ledger with no rows has nothing to name');
});

test('it is a note and never a failure: a holding property with an old engine keeps status green', () => {
  const { box, verify } = project({ 'verify/old.check.mjs': OLD }, [{ id: 'old-rule', covers: 'verify/old.check.mjs', command: 'node verify/old.check.mjs' }]);
  assert.equal(verify('run').code, 0);
  write(path.join(box.project, 'verify', 'red', 'old-rule.txt'), 'FAIL  old-rule. a defect planted by hand\n');
  const status = verify('status');
  assert.match(status.out, /^holds +old-rule/m);
  assert.match(status.out, /older engine/);
  assert.equal(status.code, 0, 'the only thing wrong is a note');
});

test('drift reads a folder in covers file by file, leaves a script path out of the project or with a variable in it alone, and cuts a long list', () => {
  const box = sandbox();
  write(path.join(box.project, 'verify', 'a.mjs'), OLD);
  write(path.join(box.project, 'verify', 'sub', 'b.mjs'), OLD);
  write(path.join(box.project, 'verify', 'sub', 'c.txt'), OLD);
  write(path.join(box.dir, 'outside.mjs'), OLD);
  const rows = [{ id: 'folder', kind: 'invariant', covers: 'verify', command: 'node ../outside.mjs /etc/x.mjs "$HOME/x.mjs"' }];
  const found = drift(box.project, rows);
  assert.equal(found.shipped, SHIPPED_VERSION);
  assert.deepEqual(found.older.map((item) => item.file), ['verify/a.mjs', 'verify/sub/b.mjs'], 'a .txt file is not a script, and a path out of the project is not read');
  assert.equal(driftNote({ shipped: SHIPPED_VERSION, older: [] }), null);
  const long = driftNote({ shipped: SHIPPED_VERSION, older: Array.from({ length: 9 }, (_, n) => ({ file: `verify/f${n}.mjs`, version: 1, rows: ['a', 'b', 'c', 'd', 'e'] })) });
  assert.match(long, /9 check files carry/);
  assert.match(long, /used by a, b, c and 2 more/);
  assert.match(long, /and 3 more\n/, 'a long list is cut after six files and says how many more');
});

test('a check file of exactly two megabytes is read and one byte more is not, and a word that cannot name a script of the project is left alone', () => {
  const box = sandbox();
  const BIG = 2 * 1024 * 1024;
  const padded = (size) => { const head = OLD + '\n//'; return head + ' '.repeat(size - Buffer.byteLength(head)); };
  write(path.join(box.project, 'verify', 'at-limit.mjs'), padded(BIG));
  write(path.join(box.project, 'verify', 'past-limit.mjs'), padded(BIG + 1));
  assert.deepEqual([fs.statSync(path.join(box.project, 'verify', 'at-limit.mjs')).size, fs.statSync(path.join(box.project, 'verify', 'past-limit.mjs')).size], [BIG, BIG + 1]);
  assert.deepEqual(drift(box.project, [{ id: 'big', kind: 'invariant', covers: 'verify', command: 'node nothing' }]).older.map((item) => item.file), ['verify/at-limit.mjs'], 'a file past two megabytes is not a model, and it is not read');

  // Each word below names a file that is there. Only the last is the project's own script. The others look like an option, hold a character
  // the shell reads, or leave the project, and a note about them would send a person to a file that the command did not mean.
  const other = sandbox();
  for (const name of ['-flag.mjs', 'a&b.mjs', 'c;d.mjs', '$e.mjs', 'verify/abs.mjs', 'verify/plain.mjs', 'docs/readme.md']) write(path.join(other.project, name), name.endsWith('.md') ? 'text\n' : OLD);
  write(path.join(other.dir, 'out.mjs'), OLD);
  const command = 'node -flag.mjs a&b.mjs c;d.mjs $e.mjs /verify/abs.mjs ../out.mjs docs/readme.md verify/plain.mjs';
  assert.deepEqual(drift(other.project, [{ id: 'words', kind: 'invariant', covers: 'docs', command }]).older.map((item) => item.file), ['verify/plain.mjs']);
  box.cleanup();
  other.cleanup();
});

test('six files are listed in full, a seventh is counted, and a file used by three rows names them all', () => {
  const older = (count, rows = ['a']) => Array.from({ length: count }, (_, n) => ({ file: `verify/f${n}.mjs`, version: 1, rows }));
  const six = driftNote({ shipped: SHIPPED_VERSION, older: older(6) });
  assert.match(six, /6 check files carry/);
  assert.match(six, /^ {2}verify\/f5\.mjs {2}engine 1 {2}used by a$/m);
  assert.doesNotMatch(six, /and \d+ more/, 'six is not too many');
  const seven = driftNote({ shipped: SHIPPED_VERSION, older: older(7) });
  assert.match(seven, /7 check files carry/);
  assert.match(seven, /^ {2}and 1 more$/m);
  assert.doesNotMatch(seven, /verify\/f6\.mjs/, 'the seventh is not named');
  assert.match(driftNote({ shipped: SHIPPED_VERSION, older: older(1, ['a', 'b', 'c']) }), /^ {2}verify\/f0\.mjs {2}engine 1 {2}used by a, b, c$/m, 'three rows are named, and a fourth is counted');
  assert.match(driftNote({ shipped: SHIPPED_VERSION, older: older(1) }), /1 check file carries an older engine/);
});
