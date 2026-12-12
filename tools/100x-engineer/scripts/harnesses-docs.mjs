// Writes docs/harnesses.md and the README section between their markers, both computed from lib/apps.mjs.
//
//   node scripts/harnesses-docs.mjs            write both
//   node scripts/harnesses-docs.mjs --check    write nothing, exit 1 when either is out of date
import { check, write } from '../lib/harness-docs.mjs';

if (process.argv.includes('--check')) {
  const problems = check();
  if (problems.length === 0) console.log('The harness page and the README section match the table.');
  else {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
} else {
  const files = write();
  console.log('Wrote ' + files.join(' and ') + '.');
}
