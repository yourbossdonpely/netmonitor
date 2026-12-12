import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../scripts/audit-status.mjs';
import { judge as judgeNeeds } from '../scripts/ci-green.mjs';
import { judge as judgeScorecard } from '../scripts/scorecard-gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FLOORS = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'scorecard-policy.json'), 'utf8')).remote;
const AUDIT_POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'skills-audit-policy.json'), 'utf8'));
const NOW = Date.parse('2026-01-15T12:00:00Z');
const STATUSES = ['pass', 'pending', 'warn', 'fail', 'unknown'];

// What the gates read comes from outside: skills.sh answers with JSON, Scorecard answers with JSON, and GitHub fills the needs context.
// Whatever JSON arrives, each gate answers with a verdict and never throws, and a gate that says ok has no problems to list.
export function fuzz(data) {
  let parsed;
  try {
    parsed = JSON.parse(data.toString('utf8'));
  } catch {
    return;
  }
  const audit = evaluate({ audits: parsed, skills: Object.keys(AUDIT_POLICY.required).map((slug) => ({ slug, changedAt: NOW - 86400000 })), policy: AUDIT_POLICY, now: NOW });
  if (audit.ok !== (audit.problems.length === 0)) throw new Error('the audit gate says ok with problems, or not ok without any');
  for (const row of audit.rows) if (!STATUSES.includes(row.status)) throw new Error(`an audit row has the status "${row.status}"`);

  const scorecard = judgeScorecard(parsed, FLOORS);
  if (scorecard.ok !== (scorecard.problems.length === 0)) throw new Error('the scorecard gate says ok with problems, or not ok without any');

  const needs = judgeNeeds(parsed, ['test', 'skill-lint']);
  if (needs.ok !== (needs.problems.length === 0)) throw new Error('the ci-green gate says ok with problems, or not ok without any');
  if (needs.ok && ['test', 'skill-lint'].some((job) => parsed[job]?.result !== 'success')) throw new Error('the ci-green gate passed a job that did not succeed');
}
