import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cli, sandbox, write } from '../helpers.mjs';

// A toy project for the tests of 100x verify mutate: a payment function, a check with two holes a reader can name, and one row that runs it.
export const PAY = [
  'export function pay(state, amount) {',
  "  if (state.status !== 'open') throw new Error('the order is not open');",
  "  if (!Number.isInteger(amount) || amount < 1) throw new Error('the amount must be a positive whole number');",
  "  if (state.paid + amount > state.total) throw new Error('the payment is more than what is owed');",
  '  const paid = state.paid + amount;',
  "  return { ...state, paid, status: paid === state.total ? 'paid' : 'open' };",
  '}',
  '',
].join('\n');
// A check with two holes a reader can name: it never pays a closed order, and it never pays a fraction.
export const CHECK = [
  "import { pay } from '../lib/pay.mjs';",
  'const fails = [];',
  "const start = { total: 3, status: 'open', paid: 0 };",
  'const same = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`FAIL  ${name}. got ${JSON.stringify(got)}`); };',
  "same('pay one', pay(start, 1), { total: 3, status: 'open', paid: 1 });",
  "same('pay it all', pay(start, 3), { total: 3, status: 'paid', paid: 3 });",
  'for (const bad of [0, -1, 4]) {',
  '  try { pay(start, bad); fails.push(`FAIL  refuses ${bad}`); } catch { /* refused */ }',
  '}',
  "console.log(fails.length ? fails.join('\\n') : 'pass  pay');",
  'process.exitCode = fails.length ? 1 : 0;',
  '',
].join('\n');
export const COMMAND = 'node verify/pay.check.mjs';
export const RED_BY_HAND = 'FAIL  pay-rules. a defect I planted by hand made the check fail\n';

// A project with one row, run once so that it is green. env is added to what the CLI sees.
export function toy({ check = CHECK, covers = 'lib/pay.mjs,verify/pay.check.mjs', env = {} } = {}) {
  const box = sandbox();
  write(path.join(box.project, 'lib', 'pay.mjs'), PAY);
  write(path.join(box.project, 'verify', 'pay.check.mjs'), check);
  const verify = (...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env: { ...box.env, ...env } });
  const added = verify('add', 'pay-rules', '--kind', 'precondition', '--property', 'A payment is refused unless the order is open and the amount is a whole number inside what is owed', '--covers', covers, '--command', COMMAND, '--level', 'sampled');
  assert.equal(added.code, 0, added.err);
  return { box, verify, run: () => verify('run') };
}

// Every file of the project and what is in it. The evidence folders are left out when asked, because that is where a run writes.
export function tree(root, { evidence = true } = {}) {
  const found = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (!evidence && (rel === 'verify/history.tsv' || rel.startsWith('verify/mutation') || rel.startsWith('verify/red'))) continue;
      if (entry.isDirectory()) { found[rel + '/'] = ''; walk(full); } else found[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(root);
  return found;
}
