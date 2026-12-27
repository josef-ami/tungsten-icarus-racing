const { size, reduce, go, js, shot, log, done, sleep } = await import('./chrome.mjs');
const ok = (n, v) => console.log(v === true ? 'PASS' : 'FAIL', n, v === true ? '' : JSON.stringify(v));

const viewports = (process.argv[4] || '360x800,390x844,768x1024,1366x650,1440x900,1920x1080').split(',').map(s => {
  const [w, h] = s.split('x').map(Number);
  return [w, h];
});

for (const [w, h] of viewports) {
  await size(w, h);
  for (const p of ['', 'back.html', 'log.html']) {
    await reduce(true);
    const bytes = await go(p, 950);
    const pageName = p || 'home';
    ok(`${w}x${h} ${pageName} no sideways scroll`, await js('document.documentElement.scrollWidth <= innerWidth || document.documentElement.scrollWidth'));
    ok(`${w}x${h} ${pageName} button on screen after scroll`, await js(`(async () => {
      scrollTo({ top: 1e6, behavior: 'instant' });
      await new Promise(r => setTimeout(r, 120));
      const b = document.querySelector('.bar .btn-back').getBoundingClientRect();
      return b.top >= 0 && b.bottom <= innerHeight + 1 && b.width > 0;
    })()`));
    if (pageName === 'home') {
      const screens = await js('+(document.documentElement.scrollHeight / innerHeight).toFixed(2)');
      console.log(`METRIC ${w}x${h} home bytes=${Math.round(bytes / 1024)}KB screens=${screens}`);
      ok(`${w}x${h} home height <= 14 screens`, screens <= 14 || screens);
      await js('scrollTo({ top: 0, behavior: "instant" })');
      await sleep(150);
      await shot(`home-${w}x${h}`);
      // Capture key scenes on desktop 1440 & phone 390, plus #crew at EVERY viewport
      if (w === 1440 || w === 390) {
        for (const sel of ['#night', '#car', '.dawn', '#sponsor', '#app', '#fly', '#crew', '#log', '.horizon']) {
          await js(`document.querySelector('${sel}')?.scrollIntoView({ behavior: 'instant' })`);
          await sleep(sel === '.dawn' || sel === '.horizon' ? 500 : 280);
          await shot(`s-${w}-${sel.replace(/[#\.]/g, '')}`);
        }
      } else {
        await js(`document.querySelector('#crew')?.scrollIntoView({ behavior: 'instant' })`);
        await sleep(350);
        await shot(`s-${w}-crew`);
      }
    } else if (w === 1440 || w === 390) {
      await js('scrollTo({ top: 0, behavior: "instant" })');
      await sleep(200);
      await shot(`${pageName.replace('.html', '')}-${w}x${h}`, true);
    }
  }
}

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
console.log('ERRORS:', errs);
done();
