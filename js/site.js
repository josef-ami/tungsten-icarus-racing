(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };

  // Header bar darkens after scrolling past top edge
  const bar = $('.bar');
  if (bar) {
    const syncBar = () => bar.classList.toggle('scrolled', window.scrollY > 24);
    syncBar();
    window.addEventListener('scroll', syncBar, { passive: true });
  }

  // Scene 2: Night falls scroll-linked shadow spread
  const nightSec = $('#night');
  const nightShade = $('#night-shade');
  const nightLine = $('.night-line');
  if (nightSec && nightShade && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const syncNight = () => {
      const r = nightSec.getBoundingClientRect();
      const h = window.innerHeight;
      const p = Math.max(0, Math.min(1, (h * 0.92 - r.top) / (h * 0.85)));
      nightShade.style.opacity = Math.min(1, p * 1.15).toFixed(3);
      if (nightLine) nightLine.style.opacity = Math.max(0, Math.min(1, (p - 0.35) / 0.45)).toFixed(3);
    };
    window.addEventListener('scroll', syncNight, { passive: true });
    syncNight();
  }

  // Live percentage & Scene 4/9 Dawn WebGL mounting + Scene 3 part lines from data/parts.json
  const computeProgress = parts => {
    const countable = parts.filter(p => p.state !== 'none');
    if (!countable.length) return { pct: 0, ratio: 0, frameDone: 0, susp: 0, steer: 0, seat: 0, wheels: 0 };
    const allBuilt = countable.every(p => p.state === 'built');
    const sum = countable.reduce((acc, p) => {
      if (p.state === 'built') return acc + 1;
      if (typeof p.done === 'number' && typeof p.of === 'number' && p.of > 0) {
        return acc + Math.max(0, Math.min(1, p.done / p.of));
      }
      return acc;
    }, 0);
    const ratio = allBuilt ? 1 : sum / countable.length;
    let pct = Math.floor(ratio * 100);
    if (!allBuilt && pct >= 100) pct = 99;
    if (allBuilt) pct = 100;

    const byId = Object.fromEntries(parts.map(p => [p.id, p]));
    const frame = byId.frame || {};
    let frameDone = 0;
    if (frame.state === 'built') frameDone = 69;
    else if (typeof frame.done === 'number' && typeof frame.of === 'number' && frame.of > 0) {
      frameDone = Math.round(Math.max(0, Math.min(1, frame.done / frame.of)) * 69);
    }

    return {
      pct,
      ratio,
      frameDone,
      susp: byId.suspension?.state === 'built' ? 1 : 0,
      steer: byId.steering?.state === 'built' ? 1 : 0,
      seat: byId.seat?.state === 'built' ? 1 : 0,
      wheels: byId.wheels?.state === 'built' ? 1 : 0,
    };
  };

  let dawnCtrl = null;
  let horizonCtrl = null;
  let latestClubAt = 0;

  window.__HORIZON_ECHO__ = {
    setProgress(at) {
      latestClubAt = Math.max(0, Math.min(1, Number(at) || 0));
      horizonCtrl?.setState({ clubAt: latestClubAt });
    },
  };

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const mountDawn = prog => {
    const dawnCanvas = $('#dawn-canvas');
    const horizonCanvas = $('#horizon-canvas');
    const kind = isPhone() ? 'tall' : 'wide';
    const dawnState = {
      pct: prog.ratio,
      frameDone: prog.frameDone,
      susp: prog.susp,
      steer: prog.steer,
      seat: prog.seat,
      wheels: prog.wheels,
      clubAt: latestClubAt,
    };

    if (dawnCanvas && window.createDawnScene && !saveData) {
      const mountMain = () => {
        if (dawnCtrl) return;
        dawnCtrl = window.createDawnScene(dawnCanvas, {
          basePath: `img/dawn/${kind}`,
          state: dawnState,
          onReady: () => dawnCanvas.closest('.dawn')?.classList.add('has-dawn-gl'),
          onError: () => dawnCanvas.closest('.dawn')?.classList.remove('has-dawn-gl'),
        });
      };
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(e => {
          if (e.some(x => x.isIntersecting)) { mountMain(); io.disconnect(); }
        }, { rootMargin: '15% 0px' });
        io.observe(dawnCanvas);
      } else mountMain();
    }
    if (horizonCanvas && window.createDawnScene && !saveData) {
      const mountHoriz = () => {
        if (horizonCtrl) return;
        horizonCtrl = window.createDawnScene(horizonCanvas, {
          basePath: `img/dawn/${kind}`,
          skyOnly: true,
          state: dawnState,
          onReady: () => horizonCanvas.closest('.horizon')?.classList.add('has-horizon-gl'),
        });
      };
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(e => {
          if (e.some(x => x.isIntersecting)) { mountHoriz(); io.disconnect(); }
        }, { rootMargin: '90% 0px' });
        io.observe(horizonCanvas);
      } else mountHoriz();
    }
    if (window.__FLY_MAP__) window.__FLY_MAP__.setBuildPct(prog.ratio);
    void dawnCtrl; void horizonCtrl; void reducedMotion;
  };

  fetch('data/parts.json')
    .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(({ parts }) => {
      const prog = computeProgress(parts);
      document.querySelectorAll('[data-percent]').forEach(el => {
        el.textContent = `${prog.pct}%`;
      });

      // Populate Scene 3 part names, lines, and gold built state (gold ONLY means built)
      parts.forEach(p => {
        const card = document.querySelector(`[data-part="${p.id}"]`);
        if (!card) return;
        card.classList.toggle('is-built', p.state === 'built');
        const line = card.querySelector('[data-part-line]');
        if (line) line.textContent = p.line;
      });

      mountDawn(prog);
    })
    .catch(() => {
      mountDawn({ pct: 0, ratio: 0, frameDone: 0, susp: 0, steer: 0, seat: 0, wheels: 0 });
    });

  // Log: data/log.md. Each entry is "## 2026-12-27", text, optional ![alt](photos/name.jpg) and run: link.
  // Entry text is inserted strictly as plain text, never as HTML.
  const log = $('[data-log]');
  if (log) {
    fetch('data/log.md')
      .then(r => (r.ok ? r.text() : Promise.reject(r.status)))
      .then(text => {
        const seen = {};
        const entries = text
          .split(/^##\s+/m)
          .slice(1)
          .map(chunk => {
            const [date, ...rest] = chunk.trim().split(/\r?\n/);
            const body = rest.join('\n');
            const photo = body.match(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/);
            return {
              date: date.trim(),
              photo,
              run: body.match(/^run:\s*(https:\/\/josef-ami\.github\.io\/mach-daemon-web\/#\/run\/[\w-]+)\s*$/m)?.[1],
              words: body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^run:.*$/m, '').trim(),
            };
          });
        // Oldest first when numbering, so a second entry on one day never changes the first one's link.
        entries.reverse().forEach(e => {
          const n = (seen[e.date] = (seen[e.date] || 0) + 1);
          e.id = n > 1 ? `${e.date}-${n}` : e.date;
        });
        entries.reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

        const max = +log.dataset.log || Infinity;
        log.textContent = '';
        for (const e of entries.slice(0, max)) {
          const day = new Date(e.date + 'T00:00:00Z');
          const label = isNaN(day)
            ? e.date
            : day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
          const item = make(
            'article',
            { className: 'entry' },
            make('a', { className: 'entry-date', href: 'log.html#' + e.id, textContent: label }),
            make('p', { className: 'entry-words', textContent: e.words })
          );
          if (max === Infinity) item.id = e.id;
          if (e.photo && /^photos\//.test(e.photo[2])) {
            item.append(make('img', { src: e.photo[2], alt: e.photo[1], loading: 'lazy' }));
          }
          if (e.run) {
            item.append(make('a', { className: 'run', href: e.run, textContent: 'See the run' }));
          }
          log.append(item);
        }
        if (entries.length > max) {
          log.append(make('p', { className: 'more' }, make('a', { href: 'log.html', textContent: `All ${entries.length} entries` })));
        }
        // Surface latest log date in any [data-latest-log] element
        if (entries.length) {
          document.querySelectorAll('[data-latest-log]').forEach(el => {
            el.textContent = entries[0].date;
          });
        }
        if (max === Infinity && location.hash) {
          document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
        }
      })
      .catch(() => {});
  }

  // Fly with us: the club opens here once data/club.json has a club id. The Mach Daemon
  // server then gives one number: the metres of members who chose to share their distance.
  const count = $('#count');
  if (count) {
    fetch('data/club.json')
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(async club => {
        const show = km => {
          const safeKm = Math.max(0, Number(km) || 0);
          count.textContent = `${Math.floor(safeKm).toLocaleString('en-GB')} of ${club.goalKm.toLocaleString('en-GB')} km`;
          const at = Math.max(0, Math.min(1, safeKm / club.goalKm));
          $('.route')?.style.setProperty('--at', at);
          window.__FLY_MAP__?.setProgress(at);
          window.__HORIZON_ECHO__?.setProgress(at);
        };
        window.__CLUB_SHOW__ = show;
        show(club.lastKm);
        const joinEl = $('#join');
        if (!/^[0-9a-f-]{36}$/i.test(club.clubId)) {
          if (joinEl) joinEl.textContent = 'Opens when the app does.';
          $('#join-note')?.remove();
          return;
        }
        if (joinEl) {
          joinEl.replaceChildren(
            make('a', {
              className: 'mail',
              href: club.joinPage + club.clubId,
              target: '_blank',
              rel: 'noopener noreferrer',
              textContent: 'Join the club',
            })
          );
          if (!$('#join-note')) {
            joinEl.after(make('p', { className: 'small', id: 'join-note', textContent: 'Android only for now.' }));
          }
        }
        show(await distance(club));
      })
      .catch(() => {});
  }

  async function distance({ clubId, server, key, lastKm }) {
    const slot = 'club-km-' + clubId;
    let old = null;
    try {
      old = JSON.parse(localStorage.getItem(slot));
    } catch {}
    if (old && Date.now() - old.at < 600000) return old.km;
    try {
      const r = await fetch(`${server}/rest/v1/rpc/club_distance?p_club=${clubId}`, {
        headers: { apikey: key },
        signal: AbortSignal.timeout(8000),
      });
      const metres = r.ok ? await r.json() : null;
      if (typeof metres !== 'number' || metres < 0) throw new Error('no distance');
      const km = metres / 1000;
      try {
        localStorage.setItem(slot, JSON.stringify({ at: Date.now(), km }));
      } catch {}
      return km;
    } catch {
      return old ? old.km : lastKm;
    } // the last number we really had
  }
})();
