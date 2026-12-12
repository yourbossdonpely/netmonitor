// Draws the card GitHub shows when the repo link is unfurled on X, Slack, Discord or a chat, and the one GitHub search shows
// beside the result. One picture, 1280 by 640, the size GitHub asks for its social preview:
//
//   surface  the social preview, uploaded once in Settings, and kept here so it can be drawn again
//   rules    four things: the mask on the right, the wordmark and its label, who built it, and what it does in three lines
//   layout   copy on the left, mark on the right, both on the card's own centre line. A card is read at about half size in a
//            timeline, so the type is set large and the margins are small. Nothing here is printed
//   color    the card is a night sky, not a splash screen: near-black with a cold glow behind the mask
//
// The mask is the brand mark in docs/img/brand/mask.png, inlined as a data URL so the page needs no file requests.
// The picture is drawn at twice the size and reduced to 1280 by 640, which keeps the pixel edges of the mask sharp
// and keeps the file under the 1 MB GitHub allows. A person still has to upload it: GitHub has no API for this image.
//
//   node scripts/social-card.mjs              writes docs/img/brand/social-preview.png
//   node scripts/social-card.mjs --out a.png  writes somewhere else
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePlaywright } from '../lib/playwright.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MASK = path.join(ROOT, 'docs', 'img', 'brand', 'mask.png');

// The words on the card. The test pins them, so the picture and the sentences cannot drift apart.
// The wordmark is set as 100x rather than 100\u00d7 because it is the name the README, the command and the
// package use; the multiplication sign reads as a measurement on a card this size.
export const CARD = {
  width: 1280,
  height: 640,
  out: path.join(ROOT, 'docs', 'img', 'brand', 'social-preview.png'),
  wordmark: '100x',
  label: 'ENGINEER SKILL',
  // The owner writes the company as SpaceXSI. It is not a slip and should not be tidied into SpaceX.
  byline: '18 months of engineering research and development at Cursor / SpaceXSI',
  intro: 'A systematic approach to making coding agents reliable',
  // The integer OpenSSF Scorecard reports for this repository, from api.scorecard.dev. Pinned rather than fetched:
  // the card has to draw the same bytes on a machine with no network. A drop in the score is an edit here.
  scorecard: { label: 'OpenSSF Scorecard', score: 9 },
  points: [
    'Automatically formalize requirements into internal invariants',
    'Eliminate endless back-and-forth with agents',
    'Solve the last 10% of complex engineering work',
  ],
};

const C = { sky: '#04070e', ink: '#f2f9ff', byline: '#eef6ff', intro: '#9db4cc', point: '#c3d4e6', label: '#8ccfee', glow: 'rgba(70,160,235,.36)', sealLabel: '#2ea44f', sealScore: '#1f7a3d' };
const SANS = ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Helvetica', 'Arial', 'sans-serif'].join(',');
const MONO = ['SF Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'].join(',');

// A shield with a tick, drawn rather than fetched: the real badge is a PNG that would bring its own palette.
const SHIELD = '<svg viewBox="0 0 24 26" fill=none><path d="M12 1.6 22 5v7.6c0 6.1-4.3 10.6-10 12.9C6.3 23.2 2 18.7 2 12.6V5z" stroke="#fff" stroke-width="1.7" stroke-linejoin="round" fill="none"/><path d="M7.6 13 10.8 16.2 16.8 9.8" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Film grain, so the wide dark field does not band on a cheap screen. It sits under the type.
const GRAIN = '<svg class=grain width=1280 height=640><filter id=n><feTurbulence type=fractalNoise baseFrequency=0.85 numOctaves=3 stitchTiles=stitch/><feColorMatrix type=saturate values=0/></filter><rect width=1280 height=640 filter=url(#n)/></svg>';

export const page = (mask) => ['<!doctype html><meta charset=utf-8><style>',
  '*{margin:0;box-sizing:border-box}',
  'html,body{background:' + C.sky + '}',
  '#card{width:' + CARD.width + 'px;height:' + CARD.height + 'px;position:relative;overflow:hidden;background:' + C.sky + ';font-family:' + SANS + '}',
  '.glow{position:absolute;inset:0;background:radial-gradient(closest-side at 79% 46%,' + C.glow + ',rgba(24,70,140,.20) 52%,rgba(4,7,14,0) 78%)}',
  '.hero{position:absolute;left:862px;top:140px;width:360px;height:360px;z-index:2}',
  '.hero img{width:100%;height:100%;image-rendering:pixelated;filter:grayscale(1) brightness(1.06) drop-shadow(0 0 90px rgba(70,160,235,.5))}',
  '.copy{position:absolute;left:68px;top:0;height:100%;width:786px;display:flex;flex-direction:column;justify-content:center;z-index:3}',
  '.head{display:flex;align-items:baseline;gap:24px}',
  '.word{font:900 96px/1 ' + SANS + ';letter-spacing:-.05em;color:' + C.ink + '}',
  '.label{font:700 23px/1 ' + MONO + ';letter-spacing:.24em;color:' + C.label + '}',
  // A badge in the shape GitHub badges have, squared off: a label on the brighter green, the score on the darker one.
  '.chip{display:inline-flex;align-self:flex-start;margin-top:19px;border:1px solid rgba(255,255,255,.16);border-radius:0;overflow:hidden}',
  '.chip .k{display:inline-flex;align-items:center;gap:10px;padding:11px 17px;background:' + C.sealLabel + ';color:#fff;font:700 18px/1 ' + SANS + '}',
  '.chip svg{width:18px;height:20px;display:block;flex:none}',
  '.chip .v{padding:11px 17px;background:' + C.sealScore + ';color:#fff;font:700 19px/1 ' + SANS + '}',
  '.who{font:700 34px/1.2 ' + SANS + ';color:' + C.byline + ';margin-top:20px}',
  '.what{font:400 27px/1.28 ' + SANS + ';color:' + C.intro + ';margin-top:13px}',
  '.points{list-style:none;margin:24px 0 0;padding:0}',
  '.points li{position:relative;font:400 27px/1.28 ' + SANS + ';color:' + C.point + ';padding-left:32px;margin-bottom:14px}',
  '.points li::before{content:"";position:absolute;left:0;top:.52em;width:11px;height:11px;border-radius:1px;background:#4fb2e8}',
  '.grain{position:absolute;inset:0;z-index:4;pointer-events:none;opacity:.05}',
  '</style><div id=card><div class=glow></div>',
  '<div class=hero><img src=' + mask + '></div>',
  '<div class=copy>',
  '<div class=head><span class=word>' + CARD.wordmark + '</span><span class=label>' + CARD.label + '</span></div>',
  '<div class=chip><span class=k>' + SHIELD + CARD.scorecard.label + '</span><span class=v>' + CARD.scorecard.score + '/10</span></div>',
  '<div class=who>' + CARD.byline + '</div>',
  '<div class=what>' + CARD.intro + '</div>',
  '<ul class=points>' + CARD.points.map((t) => '<li>' + t + '</li>').join('') + '</ul>',
  '</div>',
  GRAIN,
  '</div>'].join('');

// Draw at twice the size, then reduce, so the mask's pixel edges land on exact halves instead of blurring.
export async function draw(out = CARD.out) {
  const mask = 'data:image/png;base64,' + fs.readFileSync(MASK).toString('base64');
  const { playwright } = resolvePlaywright(process.cwd());
  const browser = await playwright.chromium.launch();
  try {
    const tab = await browser.newPage({ viewport: { width: CARD.width, height: CARD.height }, deviceScaleFactor: 2 });
    await tab.setContent(page(mask));
    await tab.evaluate(() => globalThis.document.fonts.ready);
    const big = await tab.locator('#card').screenshot({ type: 'png' });
    const png = await tab.evaluate(async (src) => {
      const img = new globalThis.Image();
      img.src = src;
      await img.decode();
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 640;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    }, 'data:image/png;base64,' + big.toString('base64'));
    fs.writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
    return out;
  } finally {
    await browser.close();
  }
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? path.resolve(process.argv[at + 1]) : CARD.out;
  const file = await draw(out);
  const { size } = fs.statSync(file);
  console.log('wrote ' + path.relative(ROOT, file) + ', ' + CARD.width + ' by ' + CARD.height + ', ' + Math.round(size / 1024) + ' KB');
  if (size > 1000000) throw new Error('GitHub takes a social preview up to 1 MB; this one is ' + size + ' bytes');
}