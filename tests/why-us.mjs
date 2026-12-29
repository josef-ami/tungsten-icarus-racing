// Verification suite for "Built Before Meghnad" update & Why Us:
// - Exact word-for-word results across index.html, index.md, llms.txt, llms-full.txt
// - img/builds/ total size < 8 MB, zero EXIF on ALL images in img/, zero format metadata tags on new MP4s
// - private/ never appears in git status
// - First load of home page loads zero img/builds/ resources before scrolling near #builds
// - Category nav (Prev/Next/01-03), project tabs (>=44px, wrap on 360/390px, role=tab, aria-selected, arrows)
// - Only visible clip has src mounted & plays; reduced motion shows still + Play Video button
// - RC Racing <= 760px, FastRoboX cheque <= 320px, shanto-smoke above closing line on phone
// - Talos 4-photo strip opens native <dialog> lightbox with SVG callouts on 3/4 view; no project buttons
// - No-JS raw HTML + script-disabled shows all 3 categories, all 3 Racers projects stacked, Talos 3/4 + callouts
// - 4x CPU transition smoothness (<= 50ms) and zero console errors
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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

// 1. Static repo hygiene
const staleHits = [];
for (const f of TEXT_FILES) {
  const txt = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  if (/3rd of 149/i.test(txt)) staleHits.push(`${f}: "3rd of 149"`);
  if (/World Robot Olympiad/i.test(txt)) staleHits.push(`${f}: "World Robot Olympiad"`);
  if (/no lap-time rankings|no rankings|no leaderboards|there are no rankings/i.test(txt)) {
    staleHits.push(`${f}: denies leaderboards`);
  }
}
ok('zero "3rd of 149", zero "World Robot Olympiad", zero leaderboard denials across all HTML, .md, llms*.txt', staleHits.length === 0, staleHits.join('; '));

const buildsDir = new URL('../img/builds/', import.meta.url);
const buildsBytes = readdirSync(buildsDir).reduce((acc, f) => acc + statSync(join(buildsDir.pathname, f)).size, 0);
ok('img/builds/ total size under 8 MB', buildsBytes < 8 * 1024 * 1024, `${(buildsBytes / (1024 * 1024)).toFixed(2)} MB`);
ok('old img/builds/talos.webp removed', !existsSync(new URL('../img/builds/talos.webp', import.meta.url)));

// Exact word-for-word results across home HTML, index.md, llms.txt, llms-full.txt
const EXACT_RESULTS = [
  'Champion. Accelerate 2025, IUT',
  'Champion. IUT Techathon',
  '1st runner-up. IGNITION 2026, KUET',
  '2nd runner-up. Traction, BRAC University',
  '3rd place. Techatron, UAP',
  '2nd place, Death Race. IUT Techathon',
  'Also: Champion, robo sumo. CYBERNAUTS 2026, NSU',
  'Bronze. Asia-Pacific Open Championship 2026, Hyderabad',
  'National champion. Bangladesh 2026',
  "Other self-driving cars from Shanto's teams: 1st runner-up, FastRoboX 2026, BUBT. 3rd, national round, World Robotics Olympiad 2025.",
];
const resultTargets = ['index.html', 'index.md', 'llms.txt', 'llms-full.txt'];
const missingResults = [];
for (const f of resultTargets) {
  const txt = readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/&#39;/g, "'");
  for (const r of EXACT_RESULTS) {
    if (!txt.includes(r)) missingResults.push(`${f} missing "${r}"`);
  }
  if (!txt.includes('Shamman')) missingResults.push(`${f} missing Shamman`);
  if (!txt.includes('World Robotics Olympiad')) missingResults.push(`${f} missing World Robotics Olympiad`);
}
ok('all exact results, Shamman, and World Robotics Olympiad present word-for-word in index.html, index.md, llms*.txt', missingResults.length === 0, missingResults.join('; '));

// Zero EXIF tags on EVERY image in img/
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

// Zero sensitive/encoder format tags on new MP4s
const mp4MetaBad = [];
for (const v of ['talos-run.mp4', 'soccer-goal.mp4']) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'default=noprint_wrappers=1', join('img/builds', v)], { encoding: 'utf8' });
  if (/creation_time|location|comment|title|artist|encoder=/i.test(out)) {
    mp4MetaBad.push(`${v}: ${out.trim()}`);
  }
}
ok('zero personal/encoder format tags in new MP4s (talos-run, soccer-goal)', mp4MetaBad.length === 0, mp4MetaBad.join('; '));

const talosSize = statSync(join(buildsDir.pathname, 'talos-run.mp4')).size;
ok('talos-run.mp4 strictly under 2 MB', talosSize < 2 * 1024 * 1024, `${(talosSize / 1024).toFixed(1)} KB`);

// private/ never tracked in git status
const gitStatus = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
ok('git status shows nothing from private/', !/(^|\n)...?private\//.test(gitStatus), gitStatus.split('\n').filter(l => l.includes('private/')).join('; '));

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

// 4. First load at scrollY=0 must load ZERO img/builds/ resources
await size(1440, 900);
await reduce(false);
await go('', 800);
const eagerBuilds = await js(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('img/builds/'))`);
ok('first load at scrollY=0 fetches ZERO img/builds/ assets', eagerBuilds.length === 0, JSON.stringify(eagerBuilds));

const heroCap = await js(`(() => {
  const c = document.querySelector('.sunset-caption');
  return { text: c?.textContent.trim(), size: parseFloat(getComputedStyle(c).fontSize) };
})()`);
ok('hero Concept picture >= 14px', heroCap.text === 'Concept picture' && heroCap.size >= 14, JSON.stringify(heroCap));

// 5. Scroll to #builds and verify exact copy, gold mono results, strict single visible video src
await js(`document.querySelector('#builds').scrollIntoView({ behavior: 'instant' })`);
await sleep(1000);
const buildsStatic = await js(`(() => {
  const root = document.querySelector('#builds');
  const txt = root.textContent;
  const noWeWon = !/we won/i.test(txt);
  const racersCredit = txt.includes("Won by Team Blueprint, Shanto's robotics team at IUT.");
  const alsoLine = txt.includes('Also: Champion, robo sumo. CYBERNAUTS 2026, NSU');
  const closingLine = txt.includes('Lose. Fix it. Come back.');
  const talosTabs = root.querySelectorAll('.build-slide-talos [role="tab"]').length;
  const whyText = document.querySelector('#why').textContent;
  const manifesto = whyText.includes('Why our own team?') && whyText.includes('Committees make minutes.') && whyText.includes('We make race cars.');
  const mountedOn0 = [...root.querySelectorAll('video')].filter(v => v.getAttribute('src')).map(v => v.getAttribute('src'));
  return { noWeWon, racersCredit, alsoLine, closingLine, talosTabs, manifesto, mountedOn0 };
})()`);
ok('#builds copy, no "we won", Talos has 0 tabs, manifesto, only SCARLETTE video mounted initially',
  buildsStatic.noWeWon && buildsStatic.racersCredit && buildsStatic.alsoLine && buildsStatic.closingLine && buildsStatic.talosTabs === 0 && buildsStatic.manifesto &&
  buildsStatic.mountedOn0.length === 1 && buildsStatic.mountedOn0[0].includes('scarlette-arm.mp4'),
  JSON.stringify(buildsStatic)
);

// 6. Category nav (Prev/Next), SCARLETTE scrub, Racers project tabs + arrow keys + gold mono styling + only visible video plays
const interRes = await js(`(async () => {
  const s = window.__BUILDS_STATE__;
  const root = document.querySelector('#builds');
  const zone = root.querySelector('[data-scrub-zone]');
  const svid = zone.querySelector('video');
  if (!svid.readyState) await new Promise(r => { svid.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 900); });
  const t0 = svid.currentTime;
  zone.focus();
  zone.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await new Promise(r => setTimeout(r, 120));
  const t1 = svid.currentTime;

  // Move to 02 The Racers
  document.querySelector('[data-build-next]').click();
  await new Promise(r => setTimeout(r, 180));
  const cat1 = s.activeIndex;
  const p0 = s.activeProject;
  const racerMounted = [...root.querySelectorAll('video')].filter(v => v.getAttribute('src') && !v.paused).map(v => v.getAttribute('src'));

  // Check tabs >=44px, role=tab, arrow key moves to Robo Soccer
  const tabs = [...root.querySelectorAll('.build-slide-racers [role="tab"]')];
  const tabsOk = tabs.length === 3 && tabs.every(t => t.getBoundingClientRect().height >= 44 && t.hasAttribute('aria-selected'));
  tabs[0].focus();
  tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await new Promise(r => setTimeout(r, 220));
  const p1 = s.activeProject;
  const stillCat1 = s.activeIndex === 1;
  const soccerActive = tabs[1].getAttribute('aria-selected') === 'true';
  const soccerVideoSrc = root.querySelector('[data-project-id="robo-soccer"] video').getAttribute('src') || '';
  const lfPaused = root.querySelector('[data-project-id="line-follower"] video').paused;

  // ArrowRight again -> RC Racing (max width <= 760px, no "Champion" on image)
  tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await new Promise(r => setTimeout(r, 220));
  const p2 = s.activeProject;
  const rcImg = root.querySelector('[data-project-id="rc-racing"] img');
  const rcWidth = rcImg.getBoundingClientRect().width;
  const goldCol = getComputedStyle(root.querySelector('[data-project-id="rc-racing"] .build-results li')).color;

  // Move to 03 Self-Driving Cars (Talos)
  document.querySelector('[data-build-next]').click();
  await new Promise(r => setTimeout(r, 240));
  const cat2 = s.activeIndex;
  const talosVideoSrc = root.querySelector('.build-slide-talos video').getAttribute('src') || '';
  const chequeW = root.querySelector('.talos-other-fig img').getBoundingClientRect().width;

  // Open lightbox on first thumb (talos-three-quarter -> callouts visible)
  const firstThumb = root.querySelector('[data-lightbox-idx="0"]');
  firstThumb.click();
  await new Promise(r => setTimeout(r, 120));
  const lb = document.querySelector('#talos-lightbox');
  const lbOpen = lb.open;
  const calloutsVis = !lb.querySelector('[data-lightbox-callouts]').hidden;
  lb.querySelector('[data-lightbox-close]').click();
  await new Promise(r => setTimeout(r, 80));
  const lbClosed = !lb.open && document.activeElement === firstThumb;

  return {
    scarletteScrubbed: s.scrubbed >= 1 && t1 !== t0,
    cat1, p0, tabsOk, p1, stillCat1, soccerActive,
    soccerVideoSrc, lfPaused, p2, rcWidth: Math.round(rcWidth), goldCol,
    cat2, talosVideoSrc, chequeW: Math.round(chequeW),
    lbOpen, calloutsVis, lbClosed,
    racerMounted,
  };
})()`);
ok('category nav, project tabs+arrows, single active clip, RC <=760, gold #C89B3C, Talos lightbox+callouts, cheque <=320',
  interRes.scarletteScrubbed && interRes.cat1 === 1 && interRes.p0 === 0 && interRes.tabsOk &&
  interRes.p1 === 1 && interRes.stillCat1 && interRes.soccerActive &&
  interRes.soccerVideoSrc.includes('soccer-goal.mp4') && interRes.lfPaused &&
  interRes.p2 === 2 && interRes.rcWidth <= 760 && interRes.goldCol === 'rgb(200, 155, 60)' &&
  interRes.cat2 === 2 && interRes.talosVideoSrc.includes('talos-run.mp4') && interRes.chequeW <= 320 &&
  interRes.lbOpen && interRes.calloutsVis && interRes.lbClosed,
  JSON.stringify(interRes)
);

// 7. Phone 360px & 390px: buttons wrap instead of shrinking, zero overflow, shanto-smoke above closing line
for (const [w, h] of [[360, 800], [390, 844]]) {
  await size(w, h);
  await go('#builds', 700);
  const ph = await js(`(async () => {
    const s = window.__BUILDS_STATE__;
    s.setIndex(1);
    await new Promise(r => setTimeout(r, 120));
    const tabs = [...document.querySelectorAll('.build-slide-racers [role="tab"]')];
    const tallTabs = tabs.every(t => t.getBoundingClientRect().height >= 44 && t.getBoundingClientRect().right <= innerWidth + 1);
    const noShrink = tabs.every(t => t.scrollWidth <= t.clientWidth + 1);
    const smoke = document.querySelector('.build-closing-fig').getBoundingClientRect();
    const closing = document.querySelector('.build-carry-closing').getBoundingClientRect();
    const smokeAbove = smoke.bottom <= closing.top + 8;
    const ov1 = document.documentElement.scrollWidth <= innerWidth;
    s.setProject(1, 1); await new Promise(r => setTimeout(r, 80));
    const ov1b = document.documentElement.scrollWidth <= innerWidth;
    s.setProject(1, 2); await new Promise(r => setTimeout(r, 80));
    const ov1c = document.documentElement.scrollWidth <= innerWidth;
    s.setIndex(2); await new Promise(r => setTimeout(r, 120));
    const ov2 = document.documentElement.scrollWidth <= innerWidth;
    return { tallTabs, noShrink, smokeAbove, ov1, ov1b, ov1c, ov2 };
  })()`);
  ok(`phone ${w}x${h}: tabs >=44px wrap without shrinking, smoke above closing line, no overflow`,
    ph.tallTabs && ph.noShrink && ph.smokeAbove && ph.ov1 && ph.ov1b && ph.ov1c && ph.ov2,
    JSON.stringify(ph)
  );
}

// 8. Reduced motion: videos stay paused & Play Video button visible
await reduce(true);
await size(1440, 900);
await go('?rm=1#builds', 800);
const rmRes = await js(`(() => {
  const vids = [...document.querySelectorAll('#builds video')];
  const btnVisible = getComputedStyle(document.querySelector('.build-slide-scarlette .build-play-btn')).display !== 'none';
  return { allPaused: vids.every(v => v.paused), btnVisible };
})()`);
ok('reduced motion pauses build videos and shows Play Video button', rmRes.allPaused && rmRes.btnVisible, JSON.stringify(rmRes));

// 9. No-JS raw HTML includes all 3 categories, all 3 Racers projects, and Talos 3/4 + callouts
const rawHome = await (await fetch('http://127.0.0.1:8123/')).text();
ok('no-JS raw HTML includes all 3 categories, all 3 Racers projects, and Talos 3/4 callouts',
  rawHome.includes('SCARLETTE, the robot arm') &&
  rawHome.includes('The Racers') &&
  rawHome.includes('Line Follower') &&
  rawHome.includes('Robo Soccer') &&
  rawHome.includes('RC Racing') &&
  rawHome.includes('Self-Driving Cars') &&
  rawHome.includes('talos-three-quarter.webp') &&
  rawHome.includes('>Camera<') &&
  rawHome.includes('>LiDAR<') &&
  rawHome.includes('>Steering<')
);

// 10. #builds switch FPS @ 4x CPU slowdown (no pause > 50 ms)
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
