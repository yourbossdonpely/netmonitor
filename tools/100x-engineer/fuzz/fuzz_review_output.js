import { SEVERITIES, parseFindings, parseTriage } from '../lib/review.mjs';

// The reviewer is a model and its findings.md and triage.md are whatever it wrote. Reading them must never throw, and what comes out has
// to be what the rest of the tool relies on: one finding per id, a known severity, and a known decision.
export function fuzz(data) {
  const text = data.toString('utf8');
  const { findings, warnings } = parseFindings(text);
  const ids = new Set();
  for (const finding of findings) {
    if (!/^F\d+$/.test(finding.id)) throw new Error(`"${finding.id}" is not a finding id`);
    if (ids.has(finding.id)) throw new Error(`${finding.id} is listed twice`);
    ids.add(finding.id);
    if (!SEVERITIES.includes(finding.severity)) throw new Error(`${finding.id} has the severity "${finding.severity}"`);
    if (typeof finding.title !== 'string' || !finding.title) throw new Error(`${finding.id} has no title`);
  }
  if (warnings.some((warning) => typeof warning !== 'string')) throw new Error('a warning is not a sentence');
  const { entries, errors } = parseTriage(text);
  for (const [id, entry] of entries) {
    if (!/^F\d+$/.test(id)) throw new Error(`"${id}" is not a finding id`);
    if (!['accept', 'reject', 'defer'].includes(entry.decision)) throw new Error(`${id} has the decision "${entry.decision}"`);
    if (typeof entry.reason !== 'string') throw new Error(`${id} has no reason text`);
  }
  if (errors.some((error) => typeof error !== 'string')) throw new Error('an error is not a sentence');
}
