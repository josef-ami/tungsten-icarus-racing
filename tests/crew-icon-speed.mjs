// Tests for Crew photos/copy, new icon files & manifest, bidirectional film scroll,
// and zero off-screen drawing.
import { existsSync } from 'node:fs';
const { size, reduce, go, js, log, done, sleep } = await import('./chrome.mjs');
const ok = (n, v, x) => console.log(v ? 'PASS' : 'FAIL', n, x ?? '');

// 1. Icon files exist on disk, old favicon.svg is gone
for (const f of ['img/icon.svg', 'img/icon-32.png', 'img/icon-180.png', 'img/icon-512.png', 'site.webmanifest']) {
  ok(`exists: ${f}`, existsSync(new URL('../' + f, import.meta.url)));
}
ok('old img/favicon.svg removed', !existsSync(new URL('../img/favicon.svg', import.meta.url)));

// 2. Icons & manifest linked on all 3 pages (relative links)
for (const page of ['', 'back.html', 'log.html']) {
  await size(1440, 900);
  await reduce(true);
  await go(page, 600);
  const label = page || 'index.html';
  ok(`${label} links new icons & manifest`, await js(`(() => {
    const svg = document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href');
    const png = document.querySelector('link[rel="icon"][type="image/png"]')?.getAttribute('href');
    const touch = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href');
    const man = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
    return svg === 'img/icon.svg' && png === 'img/icon-32.png' && touch === 'img/icon-180.png' && man === 'site.webmanifest';
  })()`));
}

// 3. Crew photos load with descriptive alt text, no obsolete phrases anywhere
await size(1440, 900);
await reduce(true);
await go('', 800);
await js(`document.querySelector('#crew').scrollIntoView({ behavior: 'instant' })`);
await sleep(700);
ok('all crew & proof images load with alt text', await js(`(() => {
  const imgs = [...document.querySelectorAll('#crew img')];
  return imgs.length === 5 && imgs.every(i => i.complete && i.naturalWidth > 0 && i.alt.trim().length > 10);
})()`));
ok('obsolete lines removed and Free. kept without Open source.', await js(`(() => {
  const t = document.body.textContent;
  return !t.includes('Software and design.') &&
         !t.includes('Circuits and firmware.') &&
         !t.includes('Open source.') &&
         t.includes("Free. We'll use it on Meghnad too.") &&
         t.includes('Two people. The whole car.') &&
         t.includes('3rd in Asia-Pacific, 2026. With Azmain Sheikh Rubayed.');
})()`));

// 4. Car film follows scroll forwards AND backwards (no clip src swap)
await reduce(false);
await go('', 900);
await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
await sleep(1400);
const filmCheck = await js(`(async () => {
  const s = window.__FILM_STATE__;
  const el = document.querySelector('#car');
  const top = el.getBoundingClientRect().top + scrollY;
  const span = el.offsetHeight - innerHeight;
  const scrollAndWait = async p => {
    scrollTo({ top: Math.round(top + span * p), behavior: 'instant' });
    await new Promise(r => setTimeout(r, 480));
    return { p: +s.progress.toFixed(2), frame: s.currentFrame, part: s.activeClip, src: document.querySelector('.film-video')?.src || '' };
  };
  const a = await scrollAndWait(0.10);
  const b = await scrollAndWait(0.65);
  const c = await scrollAndWait(0.25);
  return { mode: s.mode, totalFrames: s.totalFrames, a, b, c };
})()`);
ok('film moves forward and backward with scroll (single source)',
  filmCheck.b.frame > filmCheck.a.frame && filmCheck.c.frame < filmCheck.b.frame && filmCheck.a.src === filmCheck.b.src && filmCheck.b.src === filmCheck.c.src,
  JSON.stringify(filmCheck)
);

// 5. Off-screen scenes do zero drawing
await js(`scrollTo({ top: 0, behavior: 'instant' })`);
await sleep(500);
const offStart = await js(`({ ...window.__DRAW_COUNTS__ })`);
await sleep(700);
const offEnd = await js(`({ ...window.__DRAW_COUNTS__ })`);
ok('off-screen scenes (fly, fire, dawn, horizon) draw 0 times at top',
  offEnd.fly === offStart.fly && offEnd.fire === offStart.fire && offEnd.dawn === offStart.dawn && offEnd.horizon === offStart.horizon,
  JSON.stringify({ start: offStart, end: offEnd })
);

// Scroll to footer and confirm wings stops drawing completely
await js(`scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })`);
await sleep(500);
const wStart = await js(`window.__DRAW_COUNTS__.wings`);
await sleep(700);
const wEnd = await js(`window.__DRAW_COUNTS__.wings`);
ok('wings draws 0 times when scrolled off screen', wEnd === wStart, `${wStart} -> ${wEnd}`);

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
ok('no unexpected console errors', errs.length === 0, JSON.stringify(errs));
done();
