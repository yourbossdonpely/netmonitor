import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ANCHOR, AUDITS, BADGES, BADGES_RAW, COPIES, OPENSSF_PROJECT, REPORT_PAGES, REPORTS, RETIRED_BADGES, ROWS, SLUG, SONAR_KEY, holds, rowOf, withBadges } from '../scripts/trust-badges.mjs';
import { ROOT } from './helpers.mjs';

const CI = `${ANCHOR}https://github.com/${SLUG}/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/${SLUG}/actions/workflows/ci.yml)`;
const PAGE = ['# title', '', CI, '[![release](x.svg)](y)', '', 'text'].join('\n');
// The placement of the main row is tested with a list of its own, so it does not depend on which badges are live.
const MAIN = { alt: 'Main one', row: 'main', markdown: '[![Main one](https://example.com/m.svg)](https://example.com/m)' };
const SIDE = { alt: 'Side one', row: 'security', markdown: '[![Side one](https://example.com/s.svg)](https://example.com/s)' };
const TWO = [MAIN, SIDE];

test('the README and each of its 19 translations carry the main badges right under the ci badge, and the security row as a paragraph of its own under that line', () => {
  assert.ok(COPIES.length >= 20, 'the README and the 19 translations');
  const main = rowOf('main').map((badge) => badge.markdown);
  const security = rowOf('security').map((badge) => badge.markdown);
  for (const file of COPIES) {
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    const at = lines.findIndex((line) => line.startsWith(ANCHOR));
    assert.ok(at >= 0, `${file} has the ci badge`);
    assert.deepEqual(lines.slice(at + 1, at + 1 + main.length), main, `${file} lacks the main badges. Run node scripts/trust-badges.mjs`);
    const end = lines.indexOf('', at);
    assert.ok(end > at + main.length, `${file}: the line of badges ends with a blank line`);
    assert.deepEqual(lines.slice(end + 1, end + 1 + security.length), security, `${file} lacks the security row. Run node scripts/trust-badges.mjs`);
    assert.equal(lines[end + 1 + security.length], '', `${file}: the security row is a paragraph of its own, with a blank line after it`);
    assert.ok(!lines.slice(at, end).some((line) => security.includes(line)), `${file}: no security badge sits in the line of the other badges`);
    assert.ok(!lines.some((line) => line.startsWith('[![Snyk](')), `${file}: the Snyk badge is not in the README`);
  }
});

test('one OpenSSF badge stands for both levels this project earned, and it sits in the security row', () => {
  const openssf = BADGES.filter((badge) => badge.alt.startsWith('OpenSSF Best Practices'));
  assert.equal(openssf.length, 1, 'the passing level and Baseline Level 1 are one badge, not two');
  assert.equal(openssf[0].row, 'security', 'it is a security badge, so it sits with the others');
  // The whole line, not a substring: the words are hand-kept, so a level taken back has to be taken out of this file too.
  assert.equal(openssf[0].markdown, `[![OpenSSF Best Practices](https://img.shields.io/badge/OpenSSF_Best_Practices-Passing_%C2%B7_Baseline_1-brightgreen)](https://www.bestpractices.dev/projects/${OPENSSF_PROJECT})`);
  assert.ok(openssf[0].markdown.includes(`](https://www.bestpractices.dev/projects/${OPENSSF_PROJECT})`), 'it links to the project page, where every criterion and its answer are');
  assert.deepEqual(RETIRED_BADGES.map((badge) => badge.alt).includes('OpenSSF Baseline Level 1'), true, 'the badge that used to show Baseline Level 1 alone is removed from every copy');
  assert.equal(rowOf('main').length, 0, 'the main row holds no badge now that every one of them is about security');
});

test('the security row holds the gates that watch the code and two skills.sh audits, and each badge has a row that is known', () => {
  assert.deepEqual(rowOf('security').map((badge) => badge.alt), ['OpenSSF Best Practices', 'OpenSSF Scorecard', 'SonarCloud quality gate', 'CodeRabbit reviews', 'Gen Agent Trust Hub', 'Socket Security']);
  assert.ok(!BADGES.some((badge) => badge.alt === 'Snyk'), 'the Snyk badge is not shown in the README');
  for (const badge of BADGES) assert.ok(ROWS.includes(badge.row), `${badge.alt} is in a known row`);
  assert.equal(rowOf('main').length + rowOf('security').length, BADGES.length, 'every badge is in one row');
  assert.ok(!rowOf('main').some((badge) => /coderabbit/i.test(badge.alt)), 'the CodeRabbit badge is a security badge, as the owner asked');
});

test('each skills.sh audit badge shows the file that audit-status writes for that partner, and links to the report of skills.sh', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'audit-status.yml'), 'utf8');
  const publisher = fs.readFileSync(path.join(ROOT, 'scripts', 'publish-badges.mjs'), 'utf8');
  assert.match(workflow, /badges branch/, 'the workflow publishes to the badges branch');
  assert.match(publisher, /branch = 'badges'/, 'and that is the branch the publisher writes to');
  assert.ok(BADGES_RAW.endsWith('/badges'));
  assert.deepEqual(Object.keys(REPORT_PAGES), ['ath', 'socket'], 'the README shows the Gen Agent Trust Hub and Socket Security audits');
  assert.deepEqual(AUDITS.map((badge) => badge.alt), ['Gen Agent Trust Hub', 'Socket Security']);
  for (const [key, name] of Object.entries({ ath: 'Gen Agent Trust Hub', socket: 'Socket Security' })) {
    const badge = AUDITS.find((candidate) => candidate.alt === name);
    assert.ok(badge.markdown.includes(`https://img.shields.io/endpoint?url=${encodeURIComponent(`${BADGES_RAW}/${key}.json`)})`), `${name} reads ${key}.json`);
    assert.ok(badge.markdown.includes(`](${REPORTS}/`), `${name} links to the report of the 100x skill`);
  }
  assert.equal(REPORTS, 'https://www.skills.sh/deadinternetstudios/100x-engineer-skill/100x/security');
});

test('every badge belongs to this repository, and the repository is the one in package.json', () => {
  const { repository } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(String(repository.url).includes(SLUG), `package.json names ${SLUG}`);
  // bestpractices.dev draws its pictures for its own project entry, and that entry names this repository as its repo_url, so the badge about it
  // points there and its URL cannot hold the slug.
  const offSite = new Set(['OpenSSF Best Practices']);
  for (const badge of BADGES) {
    const where = decodeURIComponent(badge.markdown).toLowerCase();
    const home = where.includes(SLUG.toLowerCase()) || where.includes(SONAR_KEY.toLowerCase()) || (offSite.has(badge.alt) && where.includes(`bestpractices.dev/projects/${OPENSSF_PROJECT}`));
    assert.ok(home, `${badge.alt} points at ${SLUG}, at ${SONAR_KEY} for SonarCloud, or at project ${OPENSSF_PROJECT} on bestpractices.dev`);
    assert.ok(badge.markdown.startsWith(`[![${badge.alt}](https://`), `${badge.alt} is a linked image from https`);
  }
  assert.equal(new Set(BADGES.map((badge) => badge.alt)).size, BADGES.length, 'no two badges share alt text');
});

test('the Scorecard badge reads the result the Scorecard gate reads', () => {
  const gate = fs.readFileSync(path.join(ROOT, 'scripts', 'scorecard-gate.mjs'), 'utf8');
  const scorecard = BADGES.find((badge) => badge.alt === 'OpenSSF Scorecard');
  assert.ok(scorecard, 'there is a Scorecard badge');
  assert.ok(gate.includes('api.scorecard.dev/projects/github.com/'), 'the gate reads api.scorecard.dev');
  assert.ok(scorecard.markdown.includes(`https://api.scorecard.dev/projects/github.com/${SLUG}/badge`));
});

test('the SonarCloud badge reads the project that SonarCloud analyses, and links to the page that shows its gate', () => {
  const sonar = BADGES.find((badge) => badge.alt === 'SonarCloud quality gate');
  assert.ok(sonar, 'there is a SonarCloud badge');
  assert.equal(SONAR_KEY, 'DeadInternetStudios_100x-engineer-skill', 'SonarCloud names an imported project <owner>_<repository>');
  assert.ok(sonar.markdown.includes(`https://sonarcloud.io/api/project_badges/measure?project=${SONAR_KEY}&metric=alert_status`));
  assert.ok(sonar.markdown.endsWith(`(https://sonarcloud.io/summary/new_code?id=${SONAR_KEY})`));
});

test('withBadges puts the main badges under the ci badge and the security row after that line, and a second run changes nothing', () => {
  const once = withBadges(PAGE, TWO);
  const lines = once.split('\n');
  const main = rowOf('main', TWO).map((badge) => badge.markdown);
  const security = rowOf('security', TWO).map((badge) => badge.markdown);
  assert.equal(lines[2], CI);
  assert.deepEqual(lines.slice(3, 3 + main.length), main);
  assert.equal(lines[3 + main.length], '[![release](x.svg)](y)');
  assert.equal(lines[4 + main.length], '', 'the line of badges ends');
  assert.deepEqual(lines.slice(5 + main.length, 5 + main.length + security.length), security);
  assert.equal(lines[5 + main.length + security.length], '', 'the security row is its own paragraph');
  assert.equal(lines[6 + main.length + security.length], 'text');
  assert.equal(withBadges(once, TWO), once);
  assert.equal(holds(once, TWO), true);
  assert.equal(holds(PAGE, TWO), false);
  assert.equal(holds(PAGE), false);
  assert.equal(holds(withBadges(PAGE)), true, 'the live list holds after one run too');
});

test('withBadges replaces an old copy of a badge wherever it is, removes a retired badge, and keeps every other line', () => {
  const stale = ['# title', '', '[![CodeRabbit reviews](https://old.example/badge)](https://old.example)', CI, 'text', '[![OpenSSF Scorecard](https://old.example/s)](https://old.example)', '[![Snyk](https://old.example/snyk)](https://old.example)'].join('\n');
  const fixed = withBadges(stale);
  assert.equal(holds(fixed), true);
  assert.deepEqual(RETIRED_BADGES, [{ alt: 'Snyk' }, { alt: 'OpenSSF Baseline Level 1' }]);
  assert.ok(!fixed.includes('Snyk'), 'the retired Snyk badge is removed');
  assert.ok(!fixed.includes('old.example'), 'the old lines are gone');
  assert.ok(fixed.includes('\ntext'), 'the other lines stay');
  assert.equal(fixed.split('\n').filter((line) => line.startsWith('[![CodeRabbit reviews](')).length, 1);
});

test('a security badge that sat in the line of the other badges moves to its own paragraph, and the blank lines do not pile up', () => {
  const old = ['# title', '', CI, '[![OpenSSF Scorecard](https://old.example/s)](https://old.example)', '[![release](x.svg)](y)', '', 'text'].join('\n');
  const fixed = withBadges(old);
  assert.equal(holds(fixed), true);
  assert.ok(!fixed.includes('old.example'));
  assert.ok(!fixed.includes('\n\n\n'), 'no two blank lines in a row');
  const again = ['# title', '', CI, ...rowOf('main').map((badge) => badge.markdown), '[![release](x.svg)](y)', '', ...rowOf('security').map((badge) => badge.markdown), '', 'text'].join('\n');
  assert.equal(withBadges(again), again, 'a page that has both rows keeps them, in the same place');
  const withMain = ['# title', '', CI, MAIN.markdown, '[![release](x.svg)](y)', '', SIDE.markdown, '', 'text'].join('\n');
  assert.equal(withBadges(withMain, TWO), withMain, 'a page that already has the main row keeps it, in the same place');
  const bare = ['# title', '', CI, '[![release](x.svg)](y)', '', 'text'].join('\n');
  assert.equal(withBadges(bare, TWO), ['# title', '', CI, MAIN.markdown, '[![release](x.svg)](y)', '', SIDE.markdown, '', 'text'].join('\n'), 'a main badge goes right under the ci badge');
});

test('withBadges refuses a page with no ci badge, naming the line it looked for', () => {
  assert.throws(() => withBadges('# title\n\ntext'), (error) => error.message.includes(ANCHOR));
});
