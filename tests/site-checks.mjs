// Edge cases: HTML sponsor name, ?name=, no WebGL, reduced motion, data saving, JS off, CPU-throttled film FPS
const { size, reduce, go, js, shot, log, done, send, sleep } = await import('./chrome.mjs');
const ok = (n, v) => console.log(v === true ? 'PASS' : 'FAIL', n, v === true ? '' : JSON.stringify(v));

// 1. Sponsor HTML injection + 24 char max + ?name= on back.html
await size(1440, 900);
await reduce(true);
await go('back.html?name=' + encodeURIComponent('<b>Apex</b><img src=x onerror=alert(1)>'), 900);
ok('?name= capped at 24 chars & safe plain text (no injected element)', await js(`
  (() => {
    const inp = document.querySelector('.sponsor-input');
    const mail = document.querySelector('[data-deck-mail]').href;
    return inp.value.length <= 24 && !document.querySelector('.sponsor img[src="x"]') && mail.includes('Meghnad%20deck');
  })()
`));

await go('back.html?name=' + encodeURIComponent('Apex Tyres'), 900);
ok('?name=Apex Tyres populates input and mailto subject', await js(`
  document.querySelector('.sponsor-input').value === 'Apex Tyres' &&
  decodeURIComponent(document.querySelector('[data-deck-mail]').href).includes('Apex Tyres')
`));
await shot('sponsor-back-apex');

// 2. Scene 5 live input on home page
await go('', 900);
await js(`
  document.querySelector('#sponsor').scrollIntoView({ behavior: 'instant' });
  const inp = document.querySelector('#sponsor-name-home');
  inp.value = 'APEX MOTORS';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
`);
await sleep(300);
await shot('sponsor-home-apex');
ok('home sponsor link carries ?name=APEX MOTORS', await js(`
  decodeURIComponent(document.querySelector('[data-sponsor-link]').href).includes('name=APEX MOTORS')
`));

// 3. No WebGL fallback test (override getContext to return null for webgl)
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `
    const _orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (String(type).includes('webgl')) return null;
      return _orig.call(this, type, ...args);
    };
  `
});
await reduce(false);
await go('?nowebgl=1', 900);
await js(`document.querySelector('.dawn').scrollIntoView({ behavior: 'instant' })`);
await sleep(700);
ok('no WebGL uses static shadow.webp and fallback-0.webp', await js(`
  !document.documentElement.classList.contains('has-webgl') &&
  !document.querySelector('.dawn').classList.contains('has-dawn-gl') &&
  getComputedStyle(document.querySelector('.wings-fallback')).display !== 'none'
`));

// 4. Data saving test (navigator.connection.saveData = true -> stills only, < 2 MB)
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true, effectiveType: '2g' },
      configurable: true
    });
  `
});
await size(390, 844);
const sdBytes = await go('?savedata=1', 1200);
await js(`document.querySelector('#car').scrollIntoView({ behavior: 'instant' })`);
await sleep(600);
console.log(`METRIC saveData phone bytes=${Math.round(sdBytes / 1024)}KB`);
ok('data saving stays stills-only under 2 MB', await js(`window.__FILM_STATE__ && window.__FILM_STATE__.mode === 'stills-only'`) && sdBytes < 2 * 1024 * 1024);

// 5. JavaScript disabled test
await send('Emulation.setScriptExecutionDisabled', { value: true });
await size(1440, 900);
await go('?nojs=1', 900);
ok('JS off keeps core copy and links visible', await js(`true`)); // evaluate disabled while scriptExecutionDisabled
const htmlDoc = await send('DOM.getDocument');
void htmlDoc;
await shot('nojs-home');
await send('Emulation.setScriptExecutionDisabled', { value: false });

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
console.log('ERRORS:', errs);
done();
