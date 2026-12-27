(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const root = document.documentElement;

  // Opening: the winged shadow crosses the ground and becomes the car's shadow.
  const shadow = $('#shadow');
  if (shadow && root.classList.contains('opening')) {
    const { man, car } = window.SHAPES;
    const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const clamp = t => Math.min(1, Math.max(0, t));
    const draw = m => {
      let right = '', left = '';
      for (let i = 0; i < man.length; i += 2) {
        const x = (man[i] + (car[i] - man[i]) * m).toFixed(0), y = (man[i + 1] + (car[i + 1] - man[i + 1]) * m).toFixed(0);
        right += (i ? 'L' : 'M') + x + ' ' + y; left = 'L' + -x + ' ' + y + left;
      }
      shadow.setAttribute('d', right + left + 'Z');
    };
    document.querySelectorAll('#lines path').forEach((p, i, all) => p.style.setProperty('--wait', (i / all.length * .7).toFixed(2) + 's'));
    let start;
    const step = now => {
      start ??= now;
      const t = (now - start) / 2000;
      if (t >= 1) {
        draw(1); shadow.removeAttribute('transform');
        root.classList.add('arrived');
        setTimeout(() => root.classList.remove('opening', 'arrived'), 2200);
        return;
      }
      const move = 1 - Math.pow(1 - clamp(t / .85), 3);
      shadow.setAttribute('transform', `translate(${(-1500 * (1 - move)).toFixed(0)} ${(1500 * (1 - move)).toFixed(0)}) rotate(${(24 * (1 - move)).toFixed(1)} 0 1150)`);
      draw(ease(clamp((t - .42) / .58)));
      requestAnimationFrame(step);
    };
    draw(0);
    shadow.setAttribute('transform', 'translate(-1500 1500) rotate(24 0 1150)');
    requestAnimationFrame(step);
  }

  // Parts: data/parts.json holds each part's state and line, and sets the percentage.
  const list = $('#parts');
  if (list || $('[data-percent]')) fetch('data/parts.json').then(r => r.ok ? r.json() : Promise.reject(r.status)).then(({ parts }) => {
    const count = parts.filter(p => p.state !== 'none');
    const percent = Math.round(count.filter(p => p.state === 'built').length / count.length * 100) + '%';
    document.querySelectorAll('[data-percent]').forEach(e => e.textContent = percent);
    if (!list) return;
    const pick = $('#pick'), views = {}, rows = {};
    pick.append(svg('path', { class: 'shade', 'fill-rule': 'evenodd', d: $('#detail').getAttribute('d') }));
    const choose = id => {
      for (const p of parts) {
        const on = p.id === id;
        rows[p.id].button.setAttribute('aria-expanded', on);
        rows[p.id].line.hidden = !on;
        views[p.id]?.classList.toggle('on', on);
      }
      if (views[id]) pick.append(views[id]);
    };
    list.textContent = '';
    for (const p of parts) {
      const line = make('p', { textContent: p.line, id: 'line-' + p.id, hidden: true });
      const button = make('button', { type: 'button', textContent: p.name });
      button.setAttribute('aria-controls', line.id);
      button.onclick = () => choose(p.id);
      list.append(make('li', { className: p.state }, button, line));
      rows[p.id] = { button, line };
      const source = document.getElementById('p-' + p.id);
      if (!source) continue;
      source.classList.add(p.state);
      const g = svg('g', { class: p.state });
      for (const path of source.querySelectorAll('path')) {
        const d = path.getAttribute('d');
        if (p.state !== 'none') g.append(svg('path', { class: 'hit', d }));
        g.append(svg('path', { class: 'line', d }));
      }
      g.onclick = () => choose(p.id);
      views[p.id] = g; pick.append(g);
    }
    choose(parts[0].id);
  }).catch(() => {});

  // Log: data/log.md. Each entry is "## 2026-12-27", one line of text, and optionally ![what it shows](photos/name.jpg).
  const log = $('[data-log]');
  if (log) fetch('data/log.md').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(text => {
    const seen = {}, entries = text.split(/^##\s+/m).slice(1).map(chunk => {
      const [date, ...rest] = chunk.trim().split(/\r?\n/), body = rest.join('\n');
      const photo = body.match(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/);
      return { date: date.trim(), photo, run: body.match(/^run:\s*(https:\/\/josef-ami\.github\.io\/mach-daemon-web\/#\/run\/[\w-]+)\s*$/m)?.[1],
        words: body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^run:.*$/m, '').trim() };
    });
    // Oldest first when numbering, so a second entry on one day never changes the first one's link.
    entries.reverse().forEach(e => { const n = seen[e.date] = (seen[e.date] || 0) + 1; e.id = n > 1 ? `${e.date}-${n}` : e.date; });
    entries.reverse().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    const max = +log.dataset.log || Infinity;
    log.textContent = '';
    for (const e of entries.slice(0, max)) {
      const day = new Date(e.date + 'T00:00:00Z');
      const label = isNaN(day) ? e.date : day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      const item = make('article', { className: 'entry' }, make('a', { href: 'log.html#' + e.id, textContent: label }), make('p', { textContent: e.words }));
      if (max === Infinity) item.id = e.id;
      if (e.photo && /^photos\//.test(e.photo[2])) item.append(make('img', { src: e.photo[2], alt: e.photo[1], loading: 'lazy' }));
      if (e.run) item.append(make('a', { className: 'run', href: e.run, textContent: 'See the run' }));
      log.append(item);
    }
    if (entries.length > max) log.append(make('p', { className: 'more' }, make('a', { href: 'log.html', textContent: `All ${entries.length} entries` })));
    if (max === Infinity && location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }).catch(() => {});

  // Fly with us: data/club.json says whether the club is open. With a club id, the distance is the
  // public runs that members started after they joined, read from the Mach Daemon server.
  const count = $('#count');
  if (count) fetch('data/club.json').then(r => r.ok ? r.json() : Promise.reject(r.status)).then(async club => {
    const show = km => {
      count.textContent = `${Math.floor(km).toLocaleString('en-GB')} of ${club.goalKm.toLocaleString('en-GB')} km`;
      $('.route').style.setProperty('--at', Math.min(1, km / club.goalKm));
    };
    show(club.lastKm);
    if (club.state === 'open' && /^https:\/\//.test(club.joinLink)) $('#join').replaceChildren(make('a', { className: 'mail', href: club.joinLink, textContent: 'Join the club' }));
    if (club.clubId) show(await distance(club));
  }).catch(() => {});

  async function distance({ clubId, server, key }) {
    const slot = 'club-km-' + clubId;
    try { const old = JSON.parse(localStorage.getItem(slot)); if (Date.now() - old.at < 600000) return old.km; } catch {}
    const all = async query => {
      const rows = [];
      for (;;) {
        const r = await fetch(`${server}/rest/v1/${query}&limit=1000&offset=${rows.length}`, { headers: { apikey: key }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(r.status);
        const page = await r.json();
        if (!page.length) return rows;
        rows.push(...page);
      }
    };
    const joined = new Map((await all(`club_members?select=member,joined_at&club_id=eq.${encodeURIComponent(clubId)}&order=member`)).map(m => [m.member, Date.parse(m.joined_at)]));
    const ids = [...joined.keys()];
    let metres = 0;
    for (let i = 0; i < ids.length; i += 50) {
      // Runs held for review (possible fake GPS) are left out.
      const runs = await all(`runs?select=owner,started_at,distance_m&visibility=eq.public&status=neq.review&owner=in.(${ids.slice(i, i + 50)})&order=id`);
      for (const run of runs) if (Date.parse(run.started_at) >= joined.get(run.owner)) metres += run.distance_m || 0;
    }
    const km = metres / 1000;
    try { localStorage.setItem(slot, JSON.stringify({ at: Date.now(), km })); } catch {}
    return km;
  }
})();
