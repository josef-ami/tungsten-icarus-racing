// Checks for Scene 6A (the fire), data/fire.json integrity, #app/#fly anchors,
// Scene 6B map endpoints, reduced motion, and Section 4b synthetic gravity readings.
import { readFileSync, statSync } from 'node:fs';
const { size, reduce, go, js, log, done, send, onFetch, sleep } = await import('./chrome.mjs');
const ok = (n, v, x) => console.log(v ? 'PASS' : 'FAIL', n, x ?? '');

// 1. Validate data/fire.json directly on disk
const firePath = new URL('../data/fire.json', import.meta.url);
const fireBytes = statSync(firePath).size;
const fireRaw = JSON.parse(readFileSync(firePath, 'utf8'));
const validShape =
  Array.isArray(fireRaw) &&
  fireRaw.length >= 200 &&
  fireRaw.every(p => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]));
ok('data/fire.json under 15 KB and strictly [lat, lon] pairs', fireBytes < 15 * 1024 && validShape, `${fireBytes}B, ${fireRaw.length} pts`);

// 2. Reduced motion: static SVG shown, Take It hidden, #app and #fly anchors both exist
await size(1440, 900);
await reduce(true);
await go('#app', 1000);
ok('#app anchor present and reduced motion shows static SVG without Take It', await js(`
  (() => {
    const s = window.__FIRE_SCENE__.getState();
    const takeHidden = getComputedStyle(document.querySelector('#fire-take')).display === 'none' || document.querySelector('#fire-take').hidden;
    return s.fallbackVisible && takeHidden && document.querySelector('#app').textContent.includes("We're building the car.");
  })()
`));

await go('#fly', 900);
ok('#fly anchor still works and map renders at 0 km', await js(`
  (() => {
    window.__FLY_MAP__.setProgress(0);
    return window.__FLY_MAP__.getState().targetAt === 0 && window.__FLY_MAP__.getState().earthReady;
  })()
`));
ok('map renders cleanly at full 4,620 km', await js(`
  (() => {
    window.__FLY_MAP__.setProgress(1);
    return window.__FLY_MAP__.getState().targetAt === 1 && window.__FLY_MAP__.getState().animAt === 1;
  })()
`));

// 3. Missing & damaged data/fire.json keep text + static SVG visible without throwing
let fireMode = 'normal';
const netHits = [];
onFetch(p => {
  const u = p.request.url;
  if (u.includes('fire-test-leak')) netHits.push(u);
  if (u.includes('data/fire.json')) {
    if (fireMode === '404') return send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 404, body: '' });
    if (fireMode === 'bad') return send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: Buffer.from('{"lat":1,"speed":99}').toString('base64') });
  }
  return send('Fetch.continueRequest', { requestId: p.requestId });
});
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
await reduce(false);

for (const m of ['404', 'bad']) {
  fireMode = m;
  await go('?fire=' + m, 700);
  await js(`document.querySelector('#app').scrollIntoView({ behavior: 'instant' })`);
  await sleep(500);
  ok(`data/fire.json ${m} falls back to still picture with text intact`, await js(`
    (() => {
      const s = window.__FIRE_SCENE__.getState();
      return s.dataState === 'fallback' && s.fallbackVisible && document.querySelector('#app').textContent.includes('Mach Daemon');
    })()
  `));
}

// 4. Section 4b synthetic gravity readings: Android, iOS, landscape 90/270, empty values, permission refused
fireMode = 'normal';
await go('?sensor-test', 800);
await js(`document.querySelector('#app').scrollIntoView({ behavior: 'instant' })`);
await sleep(500);
await js(`window.__FIRE_SCENE__.setProgress(1)`);

const sensorCheck = await js(`
  (() => {
    const runProfile = (baseZ, angle, tiltRightAx, tiltRightAy, tiltTopAx, tiltTopAy) => {
      window.__FIRE_SCENE__.startTake();
      // Calibrate level for 26 samples (auto-completes at 25)
      for (let i = 0; i < 26; i++) window.__FIRE_SCENE__.feedMotion(0, 0, baseZ, angle, 0.02);
      const afterCal = window.__FIRE_SCENE__.getState();
      // Feed empty/null sample — must not corrupt or become NaN
      window.__FIRE_SCENE__.feedMotion(null, undefined, NaN, angle, 0.05);
      // Roll right 30 deg for ~0.5s
      for (let i = 0; i < 12; i++) window.__FIRE_SCENE__.feedMotion(tiltRightAx, tiltRightAy, baseZ * 0.866, angle, 0.05);
      const rightState = window.__FIRE_SCENE__.getState();
      // Pitch top down 30 deg for ~0.5s
      window.__FIRE_SCENE__.startTake();
      for (let i = 0; i < 26; i++) window.__FIRE_SCENE__.feedMotion(0, 0, baseZ, angle, 0.02);
      for (let i = 0; i < 12; i++) window.__FIRE_SCENE__.feedMotion(tiltTopAx, tiltTopAy, baseZ * 0.866, angle, 0.05);
      const topState = window.__FIRE_SCENE__.getState();
      return {
        prompt: afterCal.prompt,
        levelOk: Math.abs(afterCal.smoothX) < 0.02 && Math.abs(afterCal.smoothY) < 0.02,
        rightX: +rightState.smoothX.toFixed(3),
        topY: +topState.smoothY.toFixed(3),
      };
    };
    const G = 4.903;
    const androidP = runProfile(9.806, 0, -G, 0, 0, -G);
    const iosP     = runProfile(-9.806, 0, G, 0, 0, G);
    const land90   = runProfile(9.806, 90, 0, G, -G, 0);
    const land270  = runProfile(9.806, 270, 0, -G, G, 0);
    const keys = Object.keys(localStorage).filter(k => !k.startsWith('club-km-'));
    return { androidP, iosP, land90, land270, extraKeys: keys };
  })()
`);
ok('Android portrait level + 30deg right/top roll sign & magnitude', sensorCheck.androidP.prompt === 'Tilt your phone.' && sensorCheck.androidP.levelOk && sensorCheck.androidP.rightX > 0.4 && sensorCheck.androidP.topY > 0.4, JSON.stringify(sensorCheck.androidP));
ok('iOS portrait matches Android direction automatically (no UA sniffing)', sensorCheck.iosP.levelOk && sensorCheck.iosP.rightX > 0.4 && sensorCheck.iosP.topY > 0.4, JSON.stringify(sensorCheck.iosP));
ok('Landscape 90° and 270° roll the right way on screen', sensorCheck.land90.rightX > 0.4 && sensorCheck.land90.topY > 0.4 && sensorCheck.land270.rightX > 0.4 && sensorCheck.land270.topY > 0.4, JSON.stringify({ l90: sensorCheck.land90, l270: sensorCheck.land270 }));
ok('No sensor readings written to localStorage', sensorCheck.extraKeys.length === 0, JSON.stringify(sensorCheck.extraKeys));

// Permission refused / unavailable -> Move it. with no error message
const permDenied = await js(`
  (async () => {
    window.DeviceMotionEvent = { requestPermission: async () => 'denied' };
    window.__FIRE_SCENE__.startTake();
    await new Promise(r => setTimeout(r, 80));
    const s = window.__FIRE_SCENE__.getState();
    return { mode: s.takeMode, prompt: s.prompt };
  })()
`);
ok('Permission refused switches silently to Move it.', permDenied.mode === 'pointer' && permDenied.prompt === 'Move it.', JSON.stringify(permDenied));

// Mobile #app check: scrolling to view Braking / Take It keeps handoff === 0 (no premature collapse)
await size(390, 844);
await go('?mobile-fire', 800);
await js(`(() => {
  const app = document.querySelector('#app');
  const r = app.getBoundingClientRect();
  // Scroll so the bottom of #app (Braking + Take It) sits comfortably inside the 844px viewport
  scrollTo({ top: Math.max(0, Math.round(r.bottom + scrollY - innerHeight + 24)), behavior: 'instant' });
})()`);
await sleep(300);
const mobHandoff = await js(`window.__FIRE_SCENE__.getState().handoff`);
ok('Mobile #app keeps handoff === 0 when viewing Braking & Take It', mobHandoff === 0, String(mobHandoff));

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon') && !l.includes('404')));
ok('No unexpected console errors', errs.length === 0, JSON.stringify(errs));
done();
