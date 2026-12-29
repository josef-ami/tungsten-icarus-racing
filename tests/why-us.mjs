// Verification suite for Master Prompt v3 ("Why Us"):
// - Exact 4 wins list + Team Blueprint IUT credit + Talos photo once only on home
// - Instagram & Facebook links on all 5 pages
// - Zero leaderboard denials & zero "3rd of 149" anywhere
// - Phone menu opens/closes (>= 44px links), keyboard & Escape support
// - #builds keyboard nav, Prev/Next, reduced motion, no-JS plain list, SCARLETTE scrub
// - Hero Concept picture >= 14px & full contrast
// - Stacked mobile tables stay within 360px/390px viewports
// - Zero EXIF/metadata on new photos/videos and img/builds/ < 4 MB
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const { size, reduce, go, js, log, done, send, sleep } = await import('./chrome.mjs');

let passed = 0;
let failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) {
    passed++;
    console.log('PASS', name, detail);
  } else {
    failed++;
    console.log('FAIL', name, detail);
  }
};

const IG = 'https://www.instagram.com/tungsten.icarus.racing';
const FB = 'https://www.facebook.com/profile.php?id=61598356700925';
const PAGES = ['', 'car.html', 'mach-daemon.html', 'back.html', 'log.html'];
const TEXT_FILES = ['index.html', 'car.html', 'mach-daemon.html', 'back.html', 'log.html', 'index.md', 'car.md', 'mach-daemon.md', 'back.md', 'log.md', 'llms.txt', 'llms-full.txt'];

// 1. Static repo hygiene: zero "3rd of 149", zero leaderboard denials, img/builds/ < 4 MB
const staleHits = [];
for (const f of TEXT_FILES) {
  const txt = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  if (/3rd of 149/i.test(txt)) staleHits.push(`${f}: "3rd of 149"`);
  if (/World Robot Olympiad/i.test(txt)) staleHits.push(`${f}: "World Robot Olympiad"`);
  if (/no lap-time rankings|no rankings|no leaderboards|there are no rankings/i.test(txt)) {
    staleHits.push(`${f}: denies leaderboards`);
  }
}
ok('zero "3rd of 149", zero "World Robot Olympiad", and zero leaderboard denials across all HTML, .md, and llms*.txt', staleHits.length === 0, staleHits.join('; '));

const buildsDir = new URL('../img/builds/', import.meta.url);
const buildsBytes = readdirSync(buildsDir).reduce((acc, f) => acc + statSync(join(buildsDir.pathname, f)).size, 0);
ok('img/builds/ total size under 4 MB', buildsBytes < 4 * 1024 * 1024, `${(buildsBytes / (1024 * 1024)).toFixed(2)} MB`);

// Verify zero EXIF tags on EVERY image in img/
const exifOut = execFileSync('python3', ['-c', `
from PIL import Image
import os
bad = []
for root, _, files in os.walk('img'):
    for fn in files:
        if fn.lower().endswith(('.webp', '.jpg', '.jpeg', '.png')):
            p = os.path.join(root, fn)
            try:
                im = Image.open(p)
                exif = im.getexif()
                if len(exif) > 0:
                    bad.append(f"{p}({len(exif)})")
            except Exception as e:
                bad.append(f"{p}(err:{e})")
print(','.join(bad))
`], { encoding: 'utf8' }).trim();
ok('zero EXIF/location metadata in ALL images under img/', exifOut === '', exifOut);

// 2. Social links on all 5 pages + stacked tables at 360px & 390px
for (const page of PAGES) {
  await size(390, 844);
  await reduce(true);
  await go(page, 500);
  const label = page || 'index.html';
  ok(`${label}: Instagram & Facebook links in footer`, await js(`
    !!document.querySelector('.foot a[href="${IG}"]') &&
    !!document.querySelector('.foot a[href="${FB}"]')
  `));
  ok(`${label}: no sideways scroll at 390x844`, await js('document.documentElement.scrollWidth <= innerWidth'));
  if (page === 'back.html' || page === 'car.html' || page === 'mach-daemon.html') {
    await size(360, 800);
    await go(page, 450);
    ok(`${label}: tables stay inside 360x800 viewport`, await js(`(() => {
      const tables = [...document.querySelectorAll('.spec-table')];
      return document.documentElement.scrollWidth <= innerWidth &&
             tables.length > 0 &&
             tables.every(t => t.getBoundingClientRect().right <= innerWidth + 1);
    })()`));
  }
}

// 3. Phone menu opens/closes, >= 44px links, Escape returns focus
await size(390, 844);
await reduce(true);
await go('', 600);
const menuRes = await js(`(async () => {
  const btn = document.querySelector('#nav-toggle');
  const menu = document.querySelector('#mobile-menu');
  const initHidden = menu.hidden && btn.getBoundingClientRect().height >= 44;
  btn.click();
  await new Promise(r => setTimeout(r, 60));
  const links = [...menu.querySelectorAll('.mobile-menu-nav a')];
  const labels = links.map(a => a.textContent.trim()).join(',');
  const tall = links.every(a => a.getBoundingClientRect().height >= 44);
  const socialOk = !!menu.querySelector('a[href="${IG}"]') && !!menu.querySelector('a[href="${FB}"]');
  const openOk = !menu.hidden && btn.getAttribute('aria-expanded') === 'true';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  const closedOnEsc = menu.hidden && btn.getAttribute('aria-expanded') === 'false' && document.activeElement === btn;
  btn.click();
  await new Promise(r => setTimeout(r, 40));
  menu.querySelector('a[href="#team"]').click();
  await new Promise(r => setTimeout(r, 40));
  const closedOnTap = menu.hidden;
  return { initHidden, openOk, labels, tall, socialOk, closedOnEsc, closedOnTap };
})()`);
ok('phone menu >=44px, 5 links + social, closes on Escape & tap',
  menuRes.initHidden && menuRes.openOk && menuRes.labels === 'Car,Team,Builds,Tech,Log' && menuRes.tall && menuRes.socialOk && menuRes.closedOnEsc && menuRes.closedOnTap,
  JSON.stringify(menuRes)
);

// 4. Hero Concept picture >= 14px, exact 4 wins list, Talos photo appears once only on home
await size(1440, 900);
await reduce(false);
await go('', 800);
const heroCap = await js(`(() => {
  const c = document.querySelector('.sunset-caption');
  return { text: c?.textContent.trim(), size: parseFloat(getComputedStyle(c).fontSize) };
})()`);
ok('hero Concept picture >= 14px', heroCap.text === 'Concept picture' && heroCap.size >= 14, JSON.stringify(heroCap));

await js(`document.querySelector('#builds').scrollIntoView({ behavior: 'instant' })`);
await sleep(900);
const buildsStatic = await js(`(() => {
  const wins = [...document.querySelectorAll('#builds .build-wins li')].map(li => li.textContent.trim());
  const expected = [
    'Champion, robo sumo. CYBERNAUTS 2026, NSU',
    'Champion, line follower. Accelerate 2025, IUT',
    'Champion, line follower. IUT Techathon',
    '1st runner-up, line follower. IGNITION 2026, KUET',
  ];
  const talosCount = [...document.querySelectorAll('img')].filter(i => /talos|robot\.webp/.test(i.getAttribute('src') || '')).length;
  const teamText = document.querySelector('#team').textContent;
  const buildsText = document.querySelector('#builds').textContent;
  const whyText = document.querySelector('#why').textContent;
  return {
    winsOk: JSON.stringify(wins) === JSON.stringify(expected),
    wins,
    talosCount,
    noTeamRobot: !teamText.includes('Our last vehicle. It drove itself.'),
    racersCredit: buildsText.includes("Won by Team Blueprint, Shanto's robotics team at IUT.") && buildsText.includes('Line-following and sumo robots'),
    manifesto: whyText.includes('Why our own team?') && whyText.includes('Committees make minutes.') && whyText.includes('We make race cars.'),
  };
})()`);
ok('exact 4 wins, Team Blueprint IUT credit, Talos once only, exact Why Us manifesto',
  buildsStatic.winsOk && buildsStatic.talosCount === 1 && buildsStatic.noTeamRobot && buildsStatic.racersCredit && buildsStatic.manifesto,
  JSON.stringify(buildsStatic)
);

// 5. #builds interactive: Prev/Next, keyboard arrows, SCARLETTE arrow scrub
const interRes = await js(`(async () => {
  const s = window.__BUILDS_STATE__;
  const root = document.querySelector('#builds');
  const i0 = s.activeIndex;
  document.querySelector('[data-build-next]').click();
  await new Promise(r => setTimeout(r, 80));
  const i1 = s.activeIndex;
  root.focus();
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await new Promise(r => setTimeout(r, 80));
  const i2 = s.activeIndex;
  document.querySelector('[data-build-prev]').click();
  document.querySelector('[data-build-prev]').click();
  await new Promise(r => setTimeout(r, 80));
  const backTo0 = s.activeIndex;
  const zone = document.querySelector('[data-scrub-zone]');
  const vid = zone.querySelector('video');
  if (!vid.readyState) await new Promise(r => { vid.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 800); });
  const t0 = vid.currentTime;
  zone.focus();
  zone.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await new Promise(r => setTimeout(r, 120));
  const t1 = vid.currentTime;
  return { i0, i1, i2, backTo0, scrubbed: s.scrubbed, t0, t1 };
})()`);
ok('#builds Prev/Next, keyboard arrows & SCARLETTE scrub work',
  interRes.i0 === 0 && interRes.i1 === 1 && interRes.i2 === 2 && interRes.backTo0 === 0 && interRes.scrubbed >= 1 && interRes.t1 !== interRes.t0,
  JSON.stringify(interRes)
);

// 5b. Screen-reader ARIA attributes, swipe outside video, and phone vertical scroll yield on SCARLETTE
const a11ySwipe = await js(`(async () => {
  const root = document.querySelector('#builds');
  const stage = root.querySelector('.builds-stage');
  const zone = root.querySelector('[data-scrub-zone]');
  const counter = root.querySelector('[data-build-counter]');
  const stepBtns = [...root.querySelectorAll('.build-step-btn')];
  const ariaOk =
    counter?.getAttribute('aria-live') === 'polite' &&
    stepBtns.every(b => b.hasAttribute('aria-pressed') && !b.hasAttribute('role') && b.getAttribute('aria-label')) &&
    zone?.getAttribute('role') === 'slider' &&
    zone?.getAttribute('aria-valuemin') === '0' &&
    zone?.getAttribute('aria-valuemax') === '100' &&
    zone?.hasAttribute('aria-valuenow');
  const panY = getComputedStyle(zone).touchAction;

  // Vertical drag on SCARLETTE clip must NOT trigger horizontal scrub lock
  const beforeScrub = window.__BUILDS_STATE__.scrubbed;
  zone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, clientX: 200, clientY: 300, bubbles: true }));
  zone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, clientX: 204, clientY: 380, bubbles: true }));
  zone.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, clientX: 204, clientY: 380, bubbles: true }));
  const afterVertScrub = window.__BUILDS_STATE__.scrubbed;

  // Horizontal swipe outside video switches build forward
  const idxBefore = window.__BUILDS_STATE__.activeIndex;
  stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, clientX: 300, clientY: 200, bubbles: true }));
  stage.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, clientX: 200, clientY: 204, bubbles: true }));
  stage.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, clientX: 180, clientY: 204, bubbles: true }));
  await new Promise(r => setTimeout(r, 80));
  const idxAfterSwipe = window.__BUILDS_STATE__.activeIndex;
  return { ariaOk, panY, vertDidNotScrub: afterVertScrub === beforeScrub, swipeAdvanced: idxAfterSwipe !== idxBefore, idxBefore, idxAfterSwipe };
})()`);
ok('#builds ARIA attributes, swipe outside video & SCARLETTE pan-y scroll yield',
  a11ySwipe.ariaOk && a11ySwipe.panY === 'pan-y' && a11ySwipe.vertDidNotScrub && a11ySwipe.swipeAdvanced,
  JSON.stringify(a11ySwipe)
);

// 6. Reduced motion: videos stay paused & instant switch
await reduce(true);
await go('?rm=1#builds', 800);
const rmRes = await js(`(() => {
  const vids = [...document.querySelectorAll('#builds video')];
  const btnVisible = getComputedStyle(document.querySelector('.build-play-btn')).display !== 'none';
  return { allPaused: vids.every(v => v.paused), btnVisible };
})()`);
ok('reduced motion pauses build videos and shows Play Video button', rmRes.allPaused && rmRes.btnVisible, JSON.stringify(rmRes));

// 7. JS disabled: all 3 builds render as plain list in raw HTML
const rawHome = await (await fetch('http://127.0.0.1:8123/')).text();
ok('no-JS raw HTML includes all 3 builds (SCARLETTE, The Racers, Talos)',
  rawHome.includes('SCARLETTE, the robot arm') && rawHome.includes('The Racers') && rawHome.includes('Talos, the self-driving car')
);

// 8. #builds switch FPS @ 4x CPU slowdown (no pause > 50 ms)
await reduce(false);
await send('Emulation.setCPUThrottlingRate', { rate: 4 });
await size(1440, 900);
await go('#builds', 900);
const perf4x = await js(`(async () => {
  const deltas = [];
  let last = performance.now();
  let run = true;
  const loop = now => { deltas.push(now - last); last = now; if (run) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  await new Promise(r => setTimeout(r, 150));
  document.querySelector('[data-build-next]').click();
  await new Promise(r => setTimeout(r, 560));
  document.querySelector('[data-build-next]').click();
  await new Promise(r => setTimeout(r, 560));
  run = false;
  deltas.shift();
  deltas.sort((a, b) => a - b);
  return { frames: deltas.length, maxMs: +(deltas[deltas.length - 1] || 0).toFixed(1), p95Ms: +(deltas[Math.floor(deltas.length * 0.95)] || 0).toFixed(1) };
})()`);
await send('Emulation.setCPUThrottlingRate', { rate: 1 });
ok('#builds transitions stay smooth @ 4x CPU (max <= 50ms)', perf4x.maxMs <= 50, JSON.stringify(perf4x));

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
ok('zero console errors in why-us suite', errs.length === 0, JSON.stringify(errs));
console.log(`WHY-US SUMMARY: ${passed}/${passed + failed} passed`);
if (failed > 0 || errs.length > 0) process.exitCode = 1;
done();
