import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { cli, sandbox } from './helpers.mjs';

// The one thing that must not break: a person who runs `100x install` with no flags gets every skill linked into
// ~/.agents/skills, sees the line that tells them how to call it, and can undo the whole thing with --uninstall.
const install = (box, args = []) => cli(['install', '--no-bin', '--no-unslop', ...args], { cwd: box.project, env: box.env });
const skills = (box) => path.join(box.home, '.agents', 'skills');

test('the flagless install links every skill, says how to call it, changes nothing on a second run, and undoes itself', () => {
  const box = sandbox();
  const first = install(box);
  assert.equal(first.code, 0, first.err);
  const linked = fs.readdirSync(skills(box)).filter((name) => fs.existsSync(path.join(skills(box), name, 'SKILL.md')));
  assert.equal(linked.length, 13, 'every skill in this suite is linked, and none of them is a stray file');
  assert.match(first.out, /^Installed\. Call the 100x skill with a brief in a new thread/m, 'the line that says it worked, and how to start');
  assert.match(first.out, /The other modes are skills of their own/, 'the modes are named');
  assert.ok(fs.existsSync(path.join(box.home, '.100x', 'install.json')), 'the record of what it made');
  const second = install(box);
  assert.equal(second.code, 0, second.err);
  assert.doesNotMatch(second.out, /^link\s+created/m, 'a second run makes no new link');
  const gone = cli(['install', '--uninstall'], { cwd: box.project, env: box.env });
  assert.equal(gone.code, 0, gone.err);
  assert.ok(!fs.existsSync(skills(box)) || fs.readdirSync(skills(box)).length === 0, 'uninstall takes back only what it made');
  box.cleanup();
});

test('the check fails when the install is broken, so a green run means something', () => {
  const box = sandbox();
  const bad = cli(['install', '--also', 'nope', '--no-bin', '--no-unslop'], { cwd: box.project, env: box.env });
  assert.equal(bad.code, 1, 'an install that cannot be done exits 1');
  assert.match(bad.err, /Unknown app/, 'and says why');
  box.cleanup();
});