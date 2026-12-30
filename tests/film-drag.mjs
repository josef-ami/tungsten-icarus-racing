// Verifies touch drag-to-scrub mode for "The real design" (#car) on coarse pointers,
// part chips, vertical swipe passthrough, and unchanged scroll scrubbing on desktop.
const { send, size, reduce, go, js, log, done, sleep } = await import('./chrome.mjs');
const ok = (n, v, x) => {
  console.log(v ? 'PASS' : 'FAIL', n, x ?? '');
  if (!v) failed++;
};
let failed = 0;

// 1. Desktop (fine pointer): no film--drag, scroll scrubbing still updates progress
await send('Emulation.setTouchEmulationEnabled', { enabled: false });
await size(1440, 900);
await reduce(false);
await go('', 1000);
const deskCoarse = await js(`matchMedia('(pointer: coarse)').matches`);
ok('desktop pointer is not coarse', deskCoarse === false, String(deskCoarse));
const deskHasDrag = await js(`document.querySelector('#car').classList.contains('film--drag')`);
ok('desktop #car does not have film--drag', deskHasDrag === false);

// Scroll into #car and verify progress changes with scroll
const deskScroll = await js(`(async () => {
  const sec = document.querySelector('#car');
  const top = sec.getBoundingClientRect().top + scrollY;
  const h = sec.getBoundingClientRect().height;
  window.scrollTo({ top: top + h * 0.35, behavior: 'instant' });
  await new Promise(r => setTimeout(r, 350));
  const p1 = window.__FILM_STATE__?.progress ?? 0;
  window.scrollTo({ top: top + h * 0.65, behavior: 'instant' });
  await new Promise(r => setTimeout(r, 350));
  const p2 = window.__FILM_STATE__?.progress ?? 0;
  return { p1, p2, active: document.querySelector('.film-part.is-on')?.dataset.part || 'start' };
})()`);
ok('desktop scroll scrubbing updates progress', deskScroll.p2 > deskScroll.p1 + 0.08, JSON.stringify(deskScroll));

// 2. Phone with touch emulation (coarse pointer): drag mode active
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await size(390, 844);
await reduce(false);
await go('', 1200);

const mobileCoarse = await js(`matchMedia('(pointer: coarse)').matches`);
ok('touch-emulated phone matches (pointer: coarse)', mobileCoarse === true, String(mobileCoarse));

// Trigger film lazy-load by scrolling #car into view
const mobileSetup = await js(`(async () => {
  const sec = document.querySelector('#car');
  sec.scrollIntoView({ behavior: 'instant', block: 'start' });
  await new Promise(r => setTimeout(r, 1200));
  return {
    hasDrag: sec.classList.contains('film--drag'),
    carH: Math.round(sec.getBoundingClientRect().height),
    innerH: window.innerHeight,
    p0: window.__FILM_STATE__?.progress ?? 0,
    active0: document.querySelector('.film-part.is-on')?.dataset.part || 'start',
    hintVisible: getComputedStyle(document.querySelector('.film-hint')).display !== 'none',
    chipsCount: document.querySelectorAll('.film-chip').length,
  };
})()`);
ok('mobile #car has film--drag', mobileSetup.hasDrag === true, JSON.stringify(mobileSetup));
ok('mobile #car height is about 100svh', mobileSetup.carH >= mobileSetup.innerH * 0.92 && mobileSetup.carH <= mobileSetup.innerH * 1.15, JSON.stringify(mobileSetup));
ok('mobile shows drag hint and 7 part chips', mobileSetup.hintVisible && mobileSetup.chipsCount === 7, JSON.stringify(mobileSetup));

// Ensure aligned to top of #car and wait past any initial peek
await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant', block: 'start' });`);
await sleep(400);
const beforeDrag = await js(`({ p: window.__FILM_STATE__?.progress ?? 0, part: document.querySelector('.film-part.is-on')?.dataset.part || 'start' })`);

// Dispatch a horizontal touch drag left-to-right-opposite (dragging left moves forward)
const dispatchTouch = async (type, x, y) => {
  await send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' ? [] : [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
  });
};
await dispatchTouch('touchStart', 330, 420);
for (let step = 1; step <= 10; step++) {
  await dispatchTouch('touchMove', Math.round(330 - step * 25), 420);
  await sleep(20);
}
await dispatchTouch('touchEnd', 80, 420);
await sleep(500);

const afterDrag = await js(`({
  p: window.__FILM_STATE__?.progress ?? 0,
  part: document.querySelector('.film-part.is-on')?.dataset.part || 'start',
  hintHidden: document.querySelector('.film-hint').classList.contains('is-hidden'),
})`);
ok('horizontal drag increases progress and switches active part', afterDrag.p > beforeDrag.p + 0.15 && afterDrag.part !== beforeDrag.part, JSON.stringify({ beforeDrag, afterDrag }));
ok('drag dismisses hint', afterDrag.hintHidden === true, JSON.stringify(afterDrag));

// Tap the "Wheels" chip
await js(`document.querySelector('[data-part-chip="wheels"]').click();`);
await sleep(600);
const afterWheels = await js(`({
  p: window.__FILM_STATE__?.progress ?? 0,
  part: document.querySelector('.film-part.is-on')?.dataset.part || 'start',
  pressed: document.querySelector('[data-part-chip="wheels"]').getAttribute('aria-pressed'),
})`);
ok('tapping Wheels chip activates wheels', afterWheels.part === 'wheels' && afterWheels.pressed === 'true', JSON.stringify(afterWheels));

// Vertical swipe should scroll the page without changing film progress
const beforeVert = await js(`({ y: scrollY, p: window.__FILM_STATE__?.progress ?? 0 })`);
await dispatchTouch('touchStart', 200, 560);
for (let step = 1; step <= 8; step++) {
  await dispatchTouch('touchMove', 200, Math.round(560 - step * 35));
  await sleep(20);
}
await dispatchTouch('touchEnd', 200, 280);
await sleep(400);
const afterVert = await js(`({ y: scrollY, p: window.__FILM_STATE__?.progress ?? 0 })`);
ok('vertical swipe scrolls page and keeps film progress stable', Math.abs(afterVert.y - beforeVert.y) > 40 && Math.abs(afterVert.p - beforeVert.p) < 0.02, JSON.stringify({ beforeVert, afterVert }));

console.log('CONSOLE_ERRORS:', JSON.stringify(log));
if (failed > 0) {
  console.log(`FAILED: ${failed}`);
}
done();
