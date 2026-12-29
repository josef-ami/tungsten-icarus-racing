const { size, reduce, go, js, shot, log, done, sleep, send, onFetch } = await import('./chrome.mjs');
import { readFileSync } from 'node:fs';
const ok = (n, v) => console.log(v === true ? 'PASS' : 'FAIL', n, v === true ? '' : JSON.stringify(v));

const rawParts = JSON.parse(readFileSync(new URL('../data/parts.json', import.meta.url), 'utf8'));

await size(1440, 900);
await reduce(true);
await go('', 1100);
ok('reduced motion shows finished hero & static shadow fallback', await js(`
  !document.documentElement.classList.contains('is-opening') &&
  getComputedStyle(document.querySelector('.sunset-title .r2')).opacity === '1' &&
  getComputedStyle(document.querySelector('.wings-fallback')).display !== 'none'
`));
ok('percent 0%', await js(`document.querySelector('[data-percent]').textContent === '0%'`));
ok('Scene 3 lists all 7 parts as real text', await js(`
  [...document.querySelectorAll('.film-part h3')].map(h => h.textContent).join(',') === 'Frame,Suspension,Steering,Seat,Engine,Wheels,Wings'
`));

// Log link anchor target
await go('log.html#2026-12-27', 900);
ok('log link target', await js(`!!document.querySelector('#\\\\32 026-12-27:target, .entry[id="2026-12-27"]')`));

const b64 = s => Buffer.from(s).toString('base64');
let partsBody = '';
onFetch(p => {
  const u = p.request.url;
  const give = s => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: b64(s) });
  if (u.includes('parts.json')) return give(partsBody);
  if (u.includes('log.md'))
    return give(
      '## 2026-12-28\nSecond.\nrun: https://josef-ami.github.io/mach-daemon-web/#/run/abc\n\n## 2026-12-28\nFirst <b>x</b>.\n\n## 2026-12-27\nNothing built yet.\nrun: https://evil.example/#/run/1\n'
    );
  return send('Fetch.continueRequest', { requestId: p.requestId });
});
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

// 12 of 69 tubes welded -> avg = (12/69) / 6 = 0.02898 -> floor = 2%
partsBody = JSON.stringify({
  parts: rawParts.parts.map(p => (p.id === 'frame' ? { ...p, done: 12, of: 69 } : p)),
});
await go('?tubes12', 900);
ok('12 of 69 tubes is 2%', (await js(`document.querySelector('[data-percent]').textContent`)) === '2%');
await js(`document.querySelector('.dawn').scrollIntoView({ behavior: 'instant' })`);
await sleep(900);
ok('12 of 69 tubes activates live Dawn WebGL shader', await js(`document.querySelector('.dawn').classList.contains('has-dawn-gl')`));

// One part built (frame) -> avg = 1/6 = 16.66% -> floor = 16% (prompt says "Round down")
partsBody = JSON.stringify({
  parts: rawParts.parts.map(p => (p.id === 'frame' ? { ...p, state: 'built' } : p)),
});
await go('?built1', 900);
ok('one part built (floor) is 16%', (await js(`document.querySelector('[data-percent]').textContent`)) === '16%');
ok('built part name turns gold (#C89B3C)', await js(`
  document.querySelector('[data-part="frame"]').classList.contains('is-built') &&
  getComputedStyle(document.querySelector('[data-part="frame"] h3')).color === 'rgb(200, 155, 60)'
`));

// Five parts built + engine open at 99/100 -> must cap at 99%, never 100%
partsBody = JSON.stringify({
  parts: rawParts.parts.map(p =>
    p.state === 'none' ? p : p.id === 'engine' ? { ...p, done: 99, of: 100 } : { ...p, state: 'built' }
  ),
});
await go('?cap99', 900);
ok('never shows 100% until all countable parts are built (caps at 99%)', (await js(`document.querySelector('[data-percent]').textContent`)) === '99%');

// All countable parts built -> 100%
partsBody = JSON.stringify({
  parts: rawParts.parts.map(p => (p.state === 'none' ? p : { ...p, state: 'built' })),
});
await go('?builtall', 900);
ok('all countable parts built is 100%', (await js(`document.querySelector('[data-percent]').textContent`)) === '100%');

// Log ordering, anchor links, plain text escaping, Mach Daemon run links only
await go('log.html?testlog', 900);
const got = await js(
  `[...document.querySelectorAll('.entry')].map(e => e.querySelector('a').hash + ' ' + e.querySelector('.entry-words').textContent + ' ' + (e.querySelector('.run')?.href || '-')).join('|')`
);
ok(
  'log order, links, plain text, only Mach Daemon run links',
  got === '#2026-12-28-2 Second. https://josef-ami.github.io/mach-daemon-web/#/run/abc|#2026-12-28 First <b>x</b>. -|#2026-12-27 Nothing built yet. -' || got
);

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
ok('no console errors', errs.length === 0 || errs);
done();
