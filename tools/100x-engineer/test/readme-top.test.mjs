import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './helpers.mjs';

// The top of the README and of each of its 19 translations: the title, then the two awards side by side, then the line of badges.
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const FILES = ['README.md', ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((name) => /^README\.[a-z]{2}\.md$/.test(name)).sort().map((name) => `i18n/${name}`)];
const SLUG = 'DeadInternetStudios/100x-engineer-skill';

test('the title is written with a plain x, in the README and in each translation', () => {
  assert.equal(FILES.length, 20, 'the README and the 19 translations');
  for (const file of FILES) {
    const text = read(file);
    assert.equal(text.split('\n').find((line) => line.startsWith('# ')), '# 100x ENGINEER SKILL', `${file}: the title`);
    assert.ok(!/100\s*×/.test(text), `${file} writes 100x with the multiplication sign`);
  }
});

test('the awards are one paragraph under the title: Upstar Riser Of The Week and GitNova Seismic Peak, side by side', () => {
  for (const file of FILES) {
    const text = read(file);
    const title = text.indexOf('# 100x ENGINEER SKILL');
    const tagline = text.indexOf('\n### ', title);
    const top = text.slice(title, tagline);
    assert.equal((top.match(/<p align="center">/g) || []).length, 1, `${file}: the awards are one centred paragraph, so they sit next to each other`);
    assert.ok(top.includes('href="https://upstar.dev/t/agent-skills/week/2026-11-23"'), `${file}: the Upstar award links to its week`);
    assert.ok(top.includes(`https://upstar.dev/badge/${SLUG}/award/agent-skills.svg`) && top.includes(`https://upstar.dev/badge/${SLUG}/award/agent-skills-dark.svg`), `${file}: the Upstar badge has a light and a dark image`);
    assert.ok(top.includes('Riser Of The Week in Agent skills, November 23 to 29, 2026'), `${file}: the Upstar alt text`);
    for (const theme of ['dark', 'light']) {
      assert.ok(top.includes(`https://gitnova.dev/badge/award/${SLUG}.svg?award=seismic-peak&theme=${theme}&lang=en`), `${file}: the GitNova badge in the ${theme} theme`);
    }
    assert.ok(top.includes('alt="GitNova: Seismic Peak, Mag 8.3"'), `${file}: the GitNova alt text`);
    assert.ok(top.indexOf('upstar.dev/t/') < top.indexOf('gitnova.dev'), `${file}: Upstar first, GitNova next to it`);
    assert.ok(!/Trending Agent Skill|Agent_Skill_%7C_Nov_2026|Riser Of The Day|\/day\/agent-skills/.test(text), `${file}: the old Upstar badges are gone`);
  }
});

test('the claims about token use and monthly PRs are not in the README, nor in any translation', () => {
  for (const file of FILES) {
    const text = read(file);
    assert.ok(!text.includes('tokens-30-days'), `${file}: the token picture is gone`);
    assert.ok(!/136B|\$250k/.test(text), `${file}: the token line is gone`);
    const tagline = text.split('\n').find((line) => line.startsWith('*100x'));
    assert.ok(tagline, `${file} has a tagline`);
    assert.ok(!tagline.includes('<br>') && !/1[ ,.]?000|2\s?%/.test(tagline), `${file}: the tagline says what 100x is and makes no claim about PRs a month or a rollback rate`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'docs', 'img', 'proof', 'tokens-30-days.jpg')), 'the picture is deleted');
});

test('the README and each translation open with the argument, with no dictionary entry for "100x engineer" in front of it', () => {
  for (const file of FILES) {
    const text = read(file);
    assert.ok(!/hən-drəd|hundred ordinary engineers/.test(text), `${file}: the dictionary entry is gone`);
    const after = text.slice(text.indexOf('</div>'));
    assert.ok(!/^> /m.test(after.slice(0, 800)), `${file}: no block quote between the top block and the first paragraph`);
  }
});
