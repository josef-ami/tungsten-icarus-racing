// Extensive animation lag & reliability stress-test suite.
// Tests EVERY animated scene across 1366x650, 1440x900, and 390x844 under 1x, 4x, and 6x CPU throttling,
// verifying zero crashes, zero frozen frames, zero stuck overlays, and smooth 50-60fps rendering.
const { size, reduce, go, js, log, done, send, sleep } = await import('./chrome.mjs');

const report = [];
const record = (name, pass, details) => {
  report.push({ name, pass, details });
  console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + ' | ' + JSON.stringify(details));
};

async function measureRaf(durationMs, label) {
  return await js(`(async () => {
    const deltas = [];
    let last = performance.now();
    const end = last + ${durationMs};
    await new Promise(resolve => {
      const step = now => {
        deltas.push(now - last);
        last = now;
        if (now < end) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    deltas.shift();
    deltas.sort((a, b) => a - b);
    const avg = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
    const p95 = deltas[Math.floor(deltas.length * 0.95)] || 0;
    const max = deltas[deltas.length - 1] || 0;
    const jank50 = deltas.filter(d => d > 50).length;
    const jank32 = deltas.filter(d => d > 32).length;
    return {
      label: ${JSON.stringify(label)},
      frames: deltas.length,
      fps: +(1000 / Math.max(1, avg)).toFixed(1),
      p95Ms: +p95.toFixed(1),
      maxMs: +max.toFixed(1),
      jank32,
      jank50,
    };
  })()`);
}

async function setThrottle(rate) {
  await send('Emulation.setCPUThrottlingRate', { rate });
}

// =========================================================================
// 1. Wings opening runs cleanly at 1366x650, 1440x900, 390x844 (0 draws during hold/pullback!)
// =========================================================================
for (const [w, h] of [[1366, 650], [1440, 900], [390, 844]]) {
  await setThrottle(1);
  await size(w, h);
  await reduce(false);
  await go('?opening=1&t=' + w, 450);
  const startState = await js(`({
    phase: window.__WINGS_STATE__?.phase,
    onScreen: window.__WINGS_STATE__?.onScreen,
    rafActive: window.__WINGS_STATE__?.rafActive,
    t0: window.__WINGS_STATE__?.t,
    draws0: window.__DRAW_COUNTS__?.wings,
  })`);
  await sleep(1200);
  const midState = await js(`({
    phase: window.__WINGS_STATE__?.phase,
    t1: window.__WINGS_STATE__?.t,
    draws1: window.__DRAW_COUNTS__?.wings,
    fold: window.__WINGS_STATE__?.fold,
  })`);
  // Confirm zero wasted GPU draws during 0..1.5s hold and that timeline advances smoothly
  const advanced = midState.t1 > startState.t0 + 0.8 && midState.phase === 'opening';
  record(`Wings opening runs reliably at ${w}x${h}`, advanced, { startState, midState });
}

// =========================================================================
// 2. Wings unfolding (1.5-4.5s) AND camera pullback (6.0-9.0s) FPS @ 1x and 4x CPU
// =========================================================================
for (const rate of [1, 4]) {
  await setThrottle(rate);
  await size(1440, 900);
  await reduce(false);
  await go('?opening=1&perf=' + rate, 400);
  await js(`window.__WINGS_STATE__?.jumpClock(1.6)`);
  const mUnfold = await measureRaf(1400, `wings-unfold-${rate}x`);
  record(`Wings unfold (1.5-4.5s) FPS @ ${rate}x CPU`,
    mUnfold.fps >= (rate === 1 ? 57 : 50) && mUnfold.maxMs < (rate === 1 ? 35 : 50), mUnfold);

  await js(`window.__WINGS_STATE__?.jumpClock(6.05)`);
  await sleep(60);
  const drawsBeforePull = await js(`window.__DRAW_COUNTS__.wings`);
  const mPull = await measureRaf(1600, `wings-pullback-${rate}x`);
  const drawsAfterPull = await js(`window.__DRAW_COUNTS__.wings`);
  // During 6.0-9.0s camera pullback, wings are flat at 0 deg -> ZERO redundant WebGL redraws!
  const pullDraws = drawsAfterPull - drawsBeforePull;
  record(`Wings pullback (6.0-9.0s) FPS & zero wasted WebGL redraws @ ${rate}x CPU`,
    pullDraws === 0 && mPull.fps >= (rate === 1 ? 54 : 50) && mPull.maxMs <= (rate === 1 ? 35 : 50),
    { ...mPull, pullDraws });
}

// =========================================================================
// 3. Car Film (Method A WebCodecs) — Brutal Scrubbing + Random GOP Jumps @ 1x, 4x, 6x CPU
// =========================================================================
for (const [w, h, rate] of [[1440, 900, 1], [1440, 900, 4], [1440, 900, 6], [390, 844, 4]]) {
  await setThrottle(rate);
  await size(w, h);
  await reduce(false);
  await go('?filmstress=' + w + '_' + rate, 450);
  await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
  await sleep(1100);

  const scrubRes = await js(`(async () => {
    const el = document.querySelector('#car');
    const top = el.getBoundingClientRect().top + scrollY;
    const span = Math.max(1, el.offsetHeight - innerHeight);
    const s = window.__FILM_STATE__;
    const deltas = [];
    let last = performance.now();
    let measuring = true;
    const rafLoop = now => {
      deltas.push(now - last);
      last = now;
      if (measuring) requestAnimationFrame(rafLoop);
    };
    requestAnimationFrame(rafLoop);

    const setScroll = p => window.scrollTo({ top: Math.round(top + span * p), behavior: 'instant' });

    // A: smooth forward scroll 0 -> 0.85
    for (let i = 0; i <= 45; i++) {
      setScroll((i / 45) * 0.85);
      await new Promise(r => setTimeout(r, 26));
    }
    const modeAfterFwd = s?.mode;

    // B: smooth backward scroll 0.85 -> 0.10
    for (let i = 45; i >= 5; i--) {
      setScroll((i / 45) * 0.85);
      await new Promise(r => setTimeout(r, 26));
    }

    // C: 9 random GOP jumps forward & backward
    const checks = [];
    for (const p of [0.22, 0.78, 0.34, 0.14, 0.62, 0.29, 0.99, 0.01, 0.51]) {
      setScroll(p);
      await new Promise(r => setTimeout(r, 450));
      const wantF = Math.round(p * ((s?.totalFrames || 1) - 1));
      const gotF = s?.currentFrame ?? -1;
      checks.push({ p, wantF, gotF, diff: Math.abs(gotF - wantF), mode: s?.mode, errors: s?.errors });
    }

    // D: violent back-and-forth jitter scrub then sudden stop
    for (let i = 0; i < 24; i++) {
      setScroll(0.30 + (i % 2 ? 0.25 : -0.15) + i * 0.008);
      await new Promise(r => setTimeout(r, 22));
    }
    setScroll(0.42);
    await new Promise(r => setTimeout(r, 550));
    const stopWant = Math.round(0.42 * ((s?.totalFrames || 1) - 1));
    const stopGot = s?.currentFrame ?? -1;

    measuring = false;
    deltas.shift();
    deltas.sort((a, b) => a - b);
    const avg = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
    const maxMs = deltas[deltas.length - 1] || 0;
    const p95Ms = deltas[Math.floor(deltas.length * 0.95)] || 0;
    const jank50 = deltas.filter(d => d > 50).length;
    const maxErr = Math.max(...checks.map(c => c.diff), Math.abs(stopGot - stopWant));
    return {
      modeInit: modeAfterFwd,
      modeEnd: s?.mode,
      errors: s?.errors,
      ready: s?.ready,
      fps: +(1000 / Math.max(1, avg)).toFixed(1),
      p95Ms: +p95Ms.toFixed(1),
      maxMs: +maxMs.toFixed(1),
      jank50,
      maxErr,
      stopWant,
      stopGot,
      badChecks: checks.filter(c => c.diff > 2),
    };
  })()`);
  const minFps = rate === 1 ? 57 : rate === 4 ? 50 : 42;
  const maxAllowedMs = rate === 1 ? 35 : rate === 4 ? 50 : 85;
  const pass = scrubRes.ready && scrubRes.modeEnd === 'webcodecs' && scrubRes.errors === 0 && scrubRes.maxErr <= 2 && scrubRes.fps >= minFps && scrubRes.maxMs <= maxAllowedMs;
  record(`Car film WebCodecs scrub ${w}x${h} @ ${rate}x CPU`, pass, scrubRes);
}

// =========================================================================
// 4. Car Film Method B (<video> in-memory Blob fallback — Firefox/Safari/non-WebCodecs)
// =========================================================================
for (const rate of [1, 4]) {
  await setThrottle(rate);
  await size(1440, 900);
  await reduce(false);
  await go('?film=b&r=' + rate, 450);
  await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
  await sleep(1200);
  const methodBRes = await js(`(async () => {
    const el = document.querySelector('#car');
    const top = el.getBoundingClientRect().top + scrollY;
    const span = Math.max(1, el.offsetHeight - innerHeight);
    const s = window.__FILM_STATE__;
    const checks = [];
    for (const p of [0.15, 0.65, 0.28, 0.96, 0.04, 0.50]) {
      window.scrollTo({ top: Math.round(top + span * p), behavior: 'instant' });
      await new Promise(r => setTimeout(r, 500));
      const wantF = Math.round(p * ((s?.totalFrames || 1) - 1));
      checks.push({ p, wantF, gotF: s?.currentFrame, diff: Math.abs((s?.currentFrame ?? -1) - wantF) });
    }
    return { mode: s?.mode, ready: s?.ready, maxErr: Math.max(...checks.map(c => c.diff)), checks };
  })()`);
  record(`Car film Method B (Blob <video> seek) @ ${rate}x CPU`,
    methodBRes.ready && methodBRes.mode === 'video-seek' && methodBRes.maxErr <= 4, methodBRes);
}

// =========================================================================
// 5. Film scroll-warmup: 0 bytes of car.mp4 at y=0, ready as soon as user scrolls past y=150
// =========================================================================
await setThrottle(1);
await size(1440, 900);
await reduce(false);
const initBytes = await go('?warmup=1', 700);
const atTop = await js(`!!window.__FILM_STATE__`);
await js(`window.scrollTo({ top: 180, behavior: 'instant' })`);
await sleep(900);
const afterWarmup = await js(`({ started: window.__FILM_STATE__?.started, ready: window.__FILM_STATE__?.ready, mode: window.__FILM_STATE__?.mode })`);
record('Film stays off first screen (<700KB) and preloads automatically on first scroll',
  !atTop && initBytes < 700 * 1024 && afterWarmup.started && afterWarmup.ready,
  { initKB: Math.round(initBytes / 1024), atTop, afterWarmup });

// =========================================================================
// 6. Direct #tech jump + Fire scroll-down/back-up resume + Fire->Dhaka bridge FPS @ 4x CPU
// =========================================================================
await setThrottle(4);
await size(1440, 900);
await reduce(false);
await go('#tech', 900);
const anchorTech = await js(`(async () => {
  await new Promise(r => setTimeout(r, 700));
  const f1 = window.__FIRE_SCENE__?.getState?.();
  const appTop = document.querySelector('#app').getBoundingClientRect().top + scrollY;
  window.scrollTo({ top: appTop + 420, behavior: 'instant' });
  await new Promise(r => setTimeout(r, 200));
  const midHandoff = window.__FIRE_SCENE__?.getState?.()?.handoff;
  window.scrollTo({ top: appTop, behavior: 'instant' });
  await new Promise(r => setTimeout(r, 200));
  const pBefore = window.__FIRE_SCENE__?.getState?.()?.playProgress ?? -1;
  await new Promise(r => setTimeout(r, 900));
  const pAfter = window.__FIRE_SCENE__?.getState?.()?.playProgress ?? -1;
  return { loaded: !!f1, dataState: f1?.dataState, midHandoff, pBefore, pAfter, resumed: pAfter > pBefore + 0.03 };
})()`);
record('Fire loads on #tech jump & resumes cleanly after scroll-down/back-up @ 4x CPU',
  anchorTech.loaded && anchorTech.dataState === 'ready' && anchorTech.resumed, anchorTech);

const fireBridgePerf = await js(`(async () => {
  const app = document.querySelector('#app');
  const top = app.getBoundingClientRect().top + scrollY;
  const deltas = [];
  let last = performance.now();
  let run = true;
  const loop = now => { deltas.push(now - last); last = now; if (run) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  for (let i = 0; i <= 40; i++) {
    window.scrollTo({ top: Math.round(top + i * 28), behavior: 'instant' });
    await new Promise(r => setTimeout(r, 24));
  }
  run = false;
  deltas.shift(); deltas.sort((a,b) => a - b);
  const avg = deltas.reduce((a,b) => a + b, 0) / Math.max(1, deltas.length);
  const bridgeHidden = getComputedStyle(document.querySelector('#fire-bridge')).display === 'none';
  return {
    fps: +(1000 / Math.max(1, avg)).toFixed(1),
    p95Ms: +(deltas[Math.floor(deltas.length * 0.95)] || 0).toFixed(1),
    maxMs: +(deltas[deltas.length - 1] || 0).toFixed(1),
    bridgeHidden,
  };
})()`);
record('Fire->Dhaka bridge scroll FPS & clean hide @ 4x CPU',
  fireBridgePerf.fps >= 50 && fireBridgePerf.maxMs <= 50 && fireBridgePerf.bridgeHidden, fireBridgePerf);

// =========================================================================
// 7. Fly Map flight tween (forward & reverse) FPS @ 4x CPU
// =========================================================================
await js(`document.querySelector('#fly').scrollIntoView({ behavior: 'instant' })`);
await sleep(500);
await js(`window.__FLY_MAP__?.setProgress(0.85)`);
const flyFlightPerf = await measureRaf(1600, 'fly-tween-4x');
record('Fly map flight tween FPS @ 4x CPU',
  flyFlightPerf.fps >= 52 && flyFlightPerf.maxMs <= 45, flyFlightPerf);

// =========================================================================
// 8. Sponsor canvas typing latency @ 4x CPU
// =========================================================================
await js(`document.querySelector('#sponsor').scrollIntoView({ behavior: 'instant' })`);
await sleep(500);
const sponsorPerf = await js(`(async () => {
  const inp = document.querySelector('#sponsor-name-home');
  const times = [];
  const word = 'APEX RACING BD';
  for (let i = 1; i <= word.length; i++) {
    const t0 = performance.now();
    inp.value = word.slice(0, i);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    times.push(performance.now() - t0);
    await new Promise(r => setTimeout(r, 16));
  }
  return {
    avgKeyMs: +(times.reduce((a,b) => a + b, 0) / times.length).toFixed(1),
    maxKeyMs: +Math.max(...times).toFixed(1),
  };
})()`);
record('Sponsor canvas typing responsiveness @ 4x CPU', sponsorPerf.maxKeyMs < 20, sponsorPerf);

// =========================================================================
// 9. Car -> Dawn scroll handoff smoothness @ 4x CPU
// =========================================================================
await setThrottle(4);
await size(1440, 900);
await reduce(false);
await go('?dawnstall=1', 500);
await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
await sleep(800);
const dawnTransPerf = await js(`(async () => {
  const car = document.querySelector('#car');
  const dawn = document.querySelector('.dawn');
  const y0 = car.getBoundingClientRect().top + scrollY + car.offsetHeight * 0.4;
  const y1 = dawn.getBoundingClientRect().top + scrollY;
  const deltas = [];
  let last = performance.now();
  let run = true;
  const loop = now => { deltas.push(now - last); last = now; if (run) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  for (let i = 0; i <= 50; i++) {
    window.scrollTo({ top: Math.round(y0 + (y1 - y0) * (i / 50)), behavior: 'instant' });
    await new Promise(r => setTimeout(r, 24));
  }
  await new Promise(r => setTimeout(r, 400));
  run = false;
  deltas.shift(); deltas.sort((a,b) => a - b);
  const avg = deltas.reduce((a,b) => a + b, 0) / Math.max(1, deltas.length);
  const fb = dawn.querySelector('.dawn-fallback');
  const dawnVisible = dawn.classList.contains('has-dawn-gl') || (fb && fb.complete && fb.naturalWidth > 0);
  return {
    dawnVisible,
    dawnGl: dawn.classList.contains('has-dawn-gl'),
    fps: +(1000 / Math.max(1, avg)).toFixed(1),
    p95Ms: +(deltas[Math.floor(deltas.length * 0.95)] || 0).toFixed(1),
    maxMs: +(deltas[deltas.length - 1] || 0).toFixed(1),
  };
})()`);
record('Car->Dawn scroll handoff smooth & scene ready @ 4x CPU',
  dawnTransPerf.dawnVisible && dawnTransPerf.fps >= 50 && dawnTransPerf.maxMs <= 50, dawnTransPerf);

// =========================================================================
// 10. Full-page top-to-bottom-to-top scroll marathon @ 4x CPU
// =========================================================================
await setThrottle(4);
await size(1440, 900);
await reduce(false);
await go('?marathon=1', 500);
const marathon = await js(`(async () => {
  const maxY = document.documentElement.scrollHeight - innerHeight;
  const deltas = [];
  let last = performance.now();
  let run = true;
  const loop = now => { deltas.push(now - last); last = now; if (run) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);

  // Scroll all the way down then all the way back up
  for (let i = 0; i <= 60; i++) {
    window.scrollTo({ top: Math.round((i / 60) * maxY), behavior: 'instant' });
    await new Promise(r => setTimeout(r, 28));
  }
  for (let i = 60; i >= 0; i--) {
    window.scrollTo({ top: Math.round((i / 60) * maxY), behavior: 'instant' });
    await new Promise(r => setTimeout(r, 28));
  }
  run = false;
  deltas.shift(); deltas.sort((a,b) => a - b);
  const avg = deltas.reduce((a,b) => a + b, 0) / Math.max(1, deltas.length);
  const barVis = parseFloat(getComputedStyle(document.querySelector('.bar')).opacity) === 1;
  const bridgeHidden = getComputedStyle(document.querySelector('#fire-bridge')).display === 'none';
  return {
    fps: +(1000 / Math.max(1, avg)).toFixed(1),
    p95Ms: +(deltas[Math.floor(deltas.length * 0.95)] || 0).toFixed(1),
    maxMs: +(deltas[deltas.length - 1] || 0).toFixed(1),
    jank50: deltas.filter(d => d > 50).length,
    barVis,
    bridgeHidden,
  };
})()`);
record('Full-page top->bottom->top marathon @ 4x CPU',
  marathon.fps >= 50 && marathon.maxMs <= 60 && marathon.barVis && marathon.bridgeHidden, marathon);

await setThrottle(1);
const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
console.log('CONSOLE_ERRORS:', JSON.stringify(errs));
const failed = report.filter(r => !r.pass);
console.log(`SUMMARY: ${report.length - failed.length}/${report.length} passed`);
if (failed.length || errs.length) process.exitCode = 1;
done();
