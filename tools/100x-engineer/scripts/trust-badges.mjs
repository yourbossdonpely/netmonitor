// The trust badges of the README and of its 19 translations. Each badge here stands for a gate somebody has seen green on this repository,
// so a badge is added in the change that shows the gate green, and never before. The copies are written from this list and never by hand,
// and test/trust-badges.test.mjs fails when one of them differs.
//
// Two rows. The `main` row would sit right under the `ci` badge, in the same line of badges, and it is empty: every badge this file writes
// stands for a security judgement, so they all go in the `security` row, a paragraph of its own under that line, and the row does not wrap into
// the others. That row holds one badge for the two levels the project earned on bestpractices.dev (the passing level, whose every criterion is
// answered, and Baseline Level 1, whose 24 criteria are answered on the same project), the gates that watch the code (Scorecard, SonarCloud,
// CodeRabbit) and two of the audits skills.sh published for the `100x` skill.
//
//   node scripts/trust-badges.mjs            write the badges into every copy
//   node scripts/trust-badges.mjs --check    say which copies differ, and exit 1 when one does
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTNERS } from './audit-status.mjs';
import { wantsHelp } from './plain.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SLUG = 'DeadInternetStudios/100x-engineer-skill';

export const USAGE = `Usage: node scripts/trust-badges.mjs [--check]

Writes the trust badges of README.md and of every translation in i18n/: the security row as a paragraph of its own under the line of
badges.
With --check it changes nothing and prints the files that differ.
Exit 0: every copy has the badges, or they were just written. Exit 1: --check found a copy without them.`;

// The line the badges go under, the same line in every copy. A copy without it is a README this script does not know.
export const ANCHOR = '[![ci](';

// SonarCloud names an imported project <owner>_<repository>.
export const SONAR_KEY = SLUG.replace('/', '_');

// The entry of this project on https://www.bestpractices.dev, where the criteria of the passing level are answered.
export const OPENSSF_PROJECT = 17870;

export const ROWS = ['main', 'security'];

// The audits skills.sh published for the `100x` skill. The audit-status workflow reads them (`scripts/audit-status.mjs`), judges them against
// `.github/skills-audit-policy.json` and writes one shields.io endpoint file for each partner to the `badges` branch (`scripts/publish-badges.mjs`).
// A badge here shows that file, so its words and its date are the ones the workflow wrote, and its link is the report of skills.sh.
export const BADGES_RAW = `https://raw.githubusercontent.com/${SLUG}/badges`;
export const REPORTS = `https://www.skills.sh/${SLUG.toLowerCase()}/100x/security`;
export const REPORT_PAGES = { ath: 'agent-trust-hub', socket: 'socket' };
export const AUDITS = Object.entries(REPORT_PAGES).map(([key, page]) => ({
  alt: PARTNERS[key],
  row: 'security',
  markdown: `[![${PARTNERS[key]}](https://img.shields.io/endpoint?url=${encodeURIComponent(`${BADGES_RAW}/${key}.json`)})](${REPORTS}/${page})`,
}));

// Badges that used to be shown and are still recognised, so `withBadges` removes them from every copy instead of leaving them behind.
// Snyk is no longer read by audit-status nor published to the badges branch.
// Baseline Level 1 used to be a badge of its own; the one OpenSSF badge now names both levels it stands for.
export const RETIRED_BADGES = [{ alt: 'Snyk' }, { alt: 'OpenSSF Baseline Level 1' }];

// `alt` is the text a reader and a screen reader get. A line of a copy that starts with `[![<alt>](` is this badge, whatever the rest says.
// `row` says where it goes: `main` is under the ci badge, `security` is the paragraph of its own.
export const BADGES = [
  {
    // One badge for the two levels the project holds on bestpractices.dev, because two pictures said the same thing in two places and pushed
    // the line of badges wide. Earned rather than aspirational: every passing criterion is answered there, and all 24 criteria of Baseline
    // Level 1 are answered on the same project. The picture is drawn by shields.io from the words below, so this file is the only place they
    // can drift: the link is the live record, and the test fails if the words change without this comment.
    alt: 'OpenSSF Best Practices',
    row: 'security',
    markdown: `[![OpenSSF Best Practices](https://img.shields.io/badge/OpenSSF_Best_Practices-Passing_%C2%B7_Baseline_1-brightgreen)](https://www.bestpractices.dev/projects/${OPENSSF_PROJECT})`,
  },
  {
    alt: 'OpenSSF Scorecard',
    row: 'security',
    markdown: `[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/${SLUG}/badge)](https://scorecard.dev/viewer/?uri=github.com/${SLUG})`,
  },
  {
    // The quality gate of SonarCloud's analysis of main, which judges new code. The overall security rating of the project is on the page the badge links to.
    alt: 'SonarCloud quality gate',
    row: 'security',
    markdown: `[![SonarCloud quality gate](https://sonarcloud.io/api/project_badges/measure?project=${SONAR_KEY}&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=${SONAR_KEY})`,
  },
  {
    alt: 'CodeRabbit reviews',
    row: 'security',
    markdown: `[![CodeRabbit reviews](https://img.shields.io/coderabbit/prs/github/${SLUG}?labelColor=171717&color=FF570A&label=CodeRabbit+reviews)](https://coderabbit.ai)`,
  },
  ...AUDITS,
];

export const rowOf = (row, badges = BADGES) => badges.filter((badge) => badge.row === row);

export const COPIES = [
  'README.md',
  ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((name) => name.endsWith('.md')).sort().map((name) => path.join('i18n', name)),
];

const isBadge = (line, badge) => line.startsWith(`[![${badge.alt}](`);

// The text with exactly these badges: the `main` ones as the lines right under the ci badge, and the `security` ones as a paragraph of their own
// right after the line of badges that the ci badge starts, which ends at the first blank line. A badge that is somewhere else in the text moves
// there, and the blank line that held the old paragraph goes with it, so running it twice changes nothing. Throws when the text has no ci badge. Pure.
export function withBadges(text, badges = BADGES) {
  const known = [...badges, ...RETIRED_BADGES.filter((retired) => !badges.some((badge) => badge.alt === retired.alt))];
  const kept = [];
  let afterDrop = false;
  for (const line of text.split('\n')) {
    if (known.some((badge) => isBadge(line, badge))) {
      afterDrop = true;
      continue;
    }
    if (afterDrop && line === '' && kept.at(-1) === '') {
      afterDrop = false;
      continue;
    }
    afterDrop = false;
    kept.push(line);
  }
  if (afterDrop && kept.at(-1) === '') kept.pop();
  const at = kept.findIndex((line) => line.startsWith(ANCHOR));
  if (at < 0) throw new Error(`there is no line that starts with ${ANCHOR}, so there is nothing to put the badges under`);
  const main = rowOf('main', badges);
  kept.splice(at + 1, 0, ...main.map((badge) => badge.markdown));
  const security = rowOf('security', badges);
  if (security.length) {
    let end = at + 1 + main.length;
    while (end < kept.length && kept[end] !== '') end += 1;
    kept.splice(end, 0, '', ...security.map((badge) => badge.markdown));
  }
  return kept.join('\n');
}

// Whether the text already has them. Pure.
export const holds = (text, badges = BADGES) => withBadges(text, badges) === text;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (wantsHelp(args)) {
    console.log(USAGE);
  } else {
    const stale = COPIES.filter((file) => !holds(fs.readFileSync(path.join(ROOT, file), 'utf8')));
    if (args.includes('--check')) {
      for (const file of stale) console.log(`${file} has not got the trust badges. Run node scripts/trust-badges.mjs`);
      process.exitCode = stale.length ? 1 : 0;
    } else {
      for (const file of stale) fs.writeFileSync(path.join(ROOT, file), withBadges(fs.readFileSync(path.join(ROOT, file), 'utf8')));
      console.log(`wrote the trust badges into ${stale.length} of ${COPIES.length} files`);
    }
  }
}
