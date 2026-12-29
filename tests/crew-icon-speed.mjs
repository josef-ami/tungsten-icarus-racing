// Tests for Motorsport-First overhaul: Crew photo replacement, Android icon & guidelines,
// Title Case labels, 9s Icarus opening beats + Skip + accidental-movement guard,
// removed quote, section order + legacy anchors, new icons/manifest, bidirectional film scroll,
// and zero off-screen drawing.
import { existsSync, readFileSync } from 'node:fs';
const { size, reduce, go, js, log, done, sleep } = await import('./chrome.mjs');
const ok = (n, v, x) => console.log(v ? 'PASS' : 'FAIL', n, x ?? '');

// 1. Icon files + Android icon exist on disk; old favicon.svg & deleted crew photos are gone
for (const f of ['img/icon.svg', 'img/icon-32.png', 'img/icon-180.png', 'img/icon-512.png', 'site.webmanifest', 'img/android.svg', 'img/crew/track-run.webp', 'img/crew/track-run-phone.webp', 'img/film/wide/s-start.webp', 'img/film/tall/s-start.webp']) {
  ok(`exists: ${f}`, existsSync(new URL('../' + f, import.meta.url)));
}
for (const f of ['img/favicon.svg', 'img/crew/sholok.webp', 'img/crew/shanto.webp', 'img/crew/together.webp']) {
  ok(`removed: ${f}`, !existsSync(new URL('../' + f, import.meta.url)));
}
ok('img/android.svg uses official Android Green #3DDC84', readFileSync(new URL('../img/android.svg', import.meta.url), 'utf8').includes('#3DDC84'));

// 2. Icons, manifest, meta team line, and Title Case nav/buttons on all 5 pages
for (const page of ['', 'car.html', 'mach-daemon.html', 'back.html', 'log.html']) {
  await size(1440, 900);
  await reduce(true);
  await go(page, 600);
  const label = page || 'index.html';
  ok(`${label} links new icons, manifest & SEO meta`, await js(`(() => {
    const svg = document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href');
    const png = document.querySelector('link[rel="icon"][type="image/png"]')?.getAttribute('href');
    const touch = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href');
    const man = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
    const desc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
    const nav = [...document.querySelectorAll('.bar nav a')].map(a => a.textContent.trim()).join(',');
    const cta = document.querySelector('.bar .btn-back')?.textContent.trim();
    return svg === 'img/icon.svg' && png === 'img/icon-32.png' && touch === 'img/icon-180.png' && man === 'site.webmanifest' &&
           document.title.includes('Tungsten Icarus Racing') && document.title.length <= 60 &&
           desc.length >= 115 && desc.length <= 160 &&
           nav === 'Car,Team,Builds,Tech,Log' && cta === 'Back the Car' &&
           !!document.querySelector('.foot-contact a[href^="mailto:"]');
  })()`));
  ok(`${label} has no trailing full stop on buttons`, await js(`(() => {
    const btns = [...document.querySelectorAll('button, .btn-back, .btn-app, .qa-list .mail')].map(b => b.textContent.trim());
    return btns.length > 0 && btns.every(t => !t.endsWith('.'));
  })()`));
}

// 3. Home structure, legacy anchors, Android icons, prominent WRO APAC 2026 podium, removed quote
await size(1440, 900);
await reduce(true);
await go('', 800);
await js(`document.querySelector('#team').scrollIntoView({ behavior: 'instant' })`);
await sleep(400);
await js(`document.querySelector('#team .team-pair-wrap').scrollIntoView({ behavior: 'instant', block: 'center' })`);
await sleep(500);
await js(`document.querySelector('#team .results-sub').scrollIntoView({ behavior: 'instant', block: 'center' })`);
await sleep(500);
ok('Team (#team) has prominent 825px podium + Shanto/Sholok pair + track-run loaded with alt text & no robot.webp', await js(`(() => {
  const imgs = [...document.querySelectorAll('#team img')];
  const srcs = imgs.map(i => i.currentSrc || i.src).join(' ');
  const pod = document.querySelector('#team .podium-hero-img');
  return imgs.length === 4 &&
         imgs.every(i => i.complete && i.naturalWidth > 0 && i.alt.trim().length > 10) &&
         pod && pod.naturalWidth === 825 && pod.getBoundingClientRect().width >= 560 &&
         srcs.includes('podium') && srcs.includes('shanto-cutting') && srcs.includes('sholok-coding') && srcs.includes('track-run') &&
         !srcs.includes('robot.webp') && !srcs.includes('sholok.webp') && !srcs.includes('shanto.webp') && !srcs.includes('together');
})()`));
ok('section order, legacy anchors (#results, #crew, #app, #fly), Android icons & attribution', await js(`(() => {
  const t = document.body.textContent;
  const order = ['#car', '.dawn', '#team', '#builds', '#tech', '#app', '#fly', '#log', '#why', '#sponsor', '.horizon']
    .map(sel => {
      const el = document.querySelector(sel);
      return el ? Math.round(el.getBoundingClientRect().top + scrollY) : -1;
    });
  const monotonic = order.every((y, i) => y >= 0 && (i === 0 || y >= order[i - 1]));
  const appBtns = [...document.querySelectorAll('.btn-app')];
  const appIconsOk = appBtns.length === 2 && appBtns.every(b => {
    const ic = b.querySelector('img.android-icon');
    return ic && ic.getAttribute('src') === 'img/android.svg' && ic.complete && ic.naturalWidth > 0;
  });
  return monotonic &&
         !!document.querySelector('#results') &&
         !!document.querySelector('#crew') &&
         !!document.querySelector('#app') &&
         !!document.querySelector('#fly') &&
         appIconsOk &&
         !t.includes('Then we shall fight in the shade') &&
         !t.includes('Two people. Every system.') &&
         !t.includes('Software and design.') &&
         !t.includes('Circuits and firmware.') &&
         !t.includes('Open source.') &&
         !t.includes('World Robot Olympiad') &&
         t.includes('Motorsport and engineering. Bangladesh.') &&
         t.includes('World Robotics Olympiad APAC 2026') &&
         t.includes('Not Meghnad.') &&
         t.includes('The Daily Star') &&
         t.includes('Prothom Alo') &&
         t.includes('The Business Standard') &&
         t.includes('Android is a trademark of Google LLC.') &&
         t.includes('Creative Commons 3.0 Attribution License');
})()`));
ok('verified WRO press links open safely in new tab & no forbidden words on public pages', await js(`(() => {
  const links = [...document.querySelectorAll('#team .press-link')];
  const hrefs = links.map(a => a.href);
  const safe = links.length === 3 && links.every(a => a.target === '_blank' && (a.rel || '').includes('noopener') && (a.rel || '').includes('noreferrer'));
  const t = document.body.textContent.toLowerCase();
  const cleanSpeed = t.replace(/speed doesn['’]t count/g, '').replace(/practice run\. real speed\./g, '');
  const cleanFree = t.replace(/free\. we['’]ll use it on meghnad too\./g, '');
  return safe &&
         hrefs.some(h => h.includes('thedailystar.net/news/technology/news/bangladeshi-team-wins-bronze-wro-asia-pacific-open-championship-2026-4287001')) &&
         hrefs.some(h => h.includes('prothomalo.com/lifestyle/n6i0r2gge9')) &&
         hrefs.some(h => h.includes('tbsnews.net/economy/corporates/bangladeshs-team-blueprint-wins-bronze-wro-asia-pacific-championship-1556211')) &&
         !cleanSpeed.includes('speed') &&
         !cleanFree.includes('free') &&
         !t.includes('prometheus') && !t.includes('gods') && !t.includes('stolen') &&
         !t.includes('tk ') && !t.includes('shares') && !t.includes('equity');
})()`));

// 4. Research-backed 2.2-second Icarus opening beats, accidental-scroll immunity, and Skip button
await reduce(false);
await go('?opening=1', 500);
const openCheck = await js(`(async () => {
  const w = window.__WINGS_STATE__;
  // Tiny accidental wheel tick (deltaY = 20) must NOT abort the opening
  window.dispatchEvent(new WheelEvent('wheel', { deltaY: 20 }));
  await new Promise(r => setTimeout(r, 80));
  const stillOpeningAfterTinyWheel = w.phase === 'opening';

  const snap = t => {
    w.seekOpening(t);
    const op = sel => parseFloat(getComputedStyle(document.querySelector(sel)).opacity);
    return {
      t: w.t,
      fold: w.fold,
      isOpening: document.documentElement.classList.contains('is-opening'),
      teamOp: op('.sunset-team'),
      r1Op: op('.sunset-title .r1'),
      r2Op: op('.sunset-title .r2'),
      lowerOp: op('.sunset-lower'),
      skipVisible: getComputedStyle(document.querySelector('#opening-skip')).display !== 'none' && op('#opening-skip') > 0.5,
    };
  };
  const s0 = snap(0.05);
  const s1 = snap(0.90);
  const s2 = snap(1.20);
  const s3 = snap(2.20);
  return { duration: w.duration, stillOpeningAfterTinyWheel, s0, s1, s2, s3 };
})()`);
ok('2.2s opening beats (0.05s folded+Icarus, 0.9s unfolded, 1.2s hold, 2.2s settled) & tiny wheel ignored',
  openCheck.duration === 2.2 &&
  openCheck.stillOpeningAfterTinyWheel &&
  openCheck.s0.teamOp === 1 && openCheck.s0.r1Op === 1 && openCheck.s0.fold === 1 && openCheck.s0.r2Op === 0 && openCheck.s0.skipVisible &&
  openCheck.s1.r1Op === 1 && openCheck.s1.fold === 0 && openCheck.s1.r2Op === 0 &&
  openCheck.s2.r1Op === 1 && openCheck.s2.fold === 0 && openCheck.s2.r2Op === 0 &&
  !openCheck.s3.isOpening && openCheck.s3.r2Op === 1 && openCheck.s3.lowerOp === 1 && !openCheck.s3.skipVisible,
  JSON.stringify(openCheck)
);

// Fast scroll past hero during opening clears .is-opening so header & Back the Car stay visible
await go('?opening=1&fastscroll=1', 700);
await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
await sleep(350);
ok('fast scroll past hero during opening immediately restores header & Back the Car', await js(`
  !document.documentElement.classList.contains('is-opening') &&
  parseFloat(getComputedStyle(document.querySelector('.bar')).opacity) === 1
`));

// 5. Car film follows scroll forwards AND backwards + syncs highlighted part captions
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
    const active = document.querySelector('.film-part.is-on')?.dataset.part || 'start';
    return { p: +s.progress.toFixed(2), frame: s.currentFrame, part: s.activeClip, name: active, src: document.querySelector('.film-video')?.src || '' };
  };
  const s0 = await scrollAndWait(0.03);
  const a  = await scrollAndWait(0.15);
  const b  = await scrollAndWait(0.63);
  const c  = await scrollAndWait(0.29);
  const w  = await scrollAndWait(0.95);
  return { mode: s.mode, totalFrames: s.totalFrames, s0, a, b, c, w };
})()`);
ok('film moves forward/backward & syncs start + highlighted parts + Wings',
  filmCheck.s0.name === 'start' &&
  filmCheck.a.name === 'frame' &&
  filmCheck.b.name === 'engine' &&
  filmCheck.c.name === 'suspension' &&
  filmCheck.w.name === 'wings' &&
  filmCheck.b.frame > filmCheck.a.frame &&
  filmCheck.c.frame < filmCheck.b.frame &&
  filmCheck.a.src === filmCheck.b.src && filmCheck.b.src === filmCheck.c.src,
  JSON.stringify(filmCheck)
);

// 6. Off-screen scenes do zero drawing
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
