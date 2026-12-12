import { lintText } from '../scripts/skill-lint.mjs';

// The lint reads the text of any skill. A line a stranger wrote must not make it throw or make one of its patterns take a long time
// (libFuzzer stops an input that runs past the timeout and reports it), and a finding has to name a line that exists.
export function fuzz(data) {
  const text = data.toString('utf8');
  const lines = text.split(/\r?\n/).length;
  for (const finding of lintText('skills/x/SKILL.md', text)) {
    if (!Number.isInteger(finding.line) || finding.line < 1 || finding.line > lines) throw new Error(`a finding names line ${finding.line} of ${lines}`);
    if (typeof finding.rule !== 'string' || typeof finding.message !== 'string') throw new Error('a finding has no rule or message');
  }
}
