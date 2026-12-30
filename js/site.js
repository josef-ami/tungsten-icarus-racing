(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };

  // Shared draw counters for verifying off-screen scenes do zero drawing
  window.__DRAW_COUNTS__ = Object.assign(
    { wings: 0, film: 0, dawn: 0, horizon: 0, fly: 0, fire: 0 },
    window.__DRAW_COUNTS__ || {}
  );

  // Shared live state so lazy-loaded scripts immediately sync with fetched data
  const siteState = (window.__SITE_STATE__ = {
    buildProg: { pct: 0, ratio: 0, frameDone: 0, susp: 0, steer: 0, seat: 0, wheels: 0 },
    clubAt: 0,
  });

  // =========================================================================
  // Single scroll & rAF coordinator for the whole page
  // - ONE passive scroll listener (only notes scrollY and wakes one rAF)
  // - Layout measurements run ONLY at init, resize, fonts ready, or <main> resize
  // - Stops completely when nothing is moving or tab is hidden
  // =========================================================================
  const subscribers = new Set();
  let hubScrollY = window.scrollY;
  let hubLastScrollMs = 0;
  let hubRaf = 0;

  const measureAll = () => {
    for (const sub of subscribers) {
      if (typeof sub.measure === 'function') {
        try { sub.measure(); } catch {}
      }
    }
  };

  const runTick = now => {
    hubRaf = 0;
    if (document.hidden) return;
    hubScrollY = window.scrollY;
    let keepGoing = false;
    for (const sub of subscribers) {
      if (typeof sub.tick === 'function') {
        if (sub.tick(now, hubScrollY)) keepGoing = true;
      }
    }
    if (keepGoing && !document.hidden) {
      hubRaf = requestAnimationFrame(runTick);
    }
  };

  const wakeHub = () => {
    if (document.hidden || hubRaf) return;
    hubRaf = requestAnimationFrame(runTick);
  };

  window.addEventListener(
    'scroll',
    () => {
      hubScrollY = window.scrollY;
      hubLastScrollMs = performance.now();
      wakeHub();
    },
    { passive: true }
  );

  // Schedule non-urgent GPU/canvas setup for a brief scroll pause so active scroll frames stay <16ms
  const whenScrollIdle = (fn, maxWaitMs = 450) => {
    const start = performance.now();
    const check = () => {
      const sinceScroll = performance.now() - hubLastScrollMs;
      const waited = performance.now() - start;
      if (sinceScroll >= 110 || waited >= maxWaitMs) {
        fn();
      } else {
        setTimeout(check, Math.max(20, Math.min(60, 115 - sinceScroll)));
      }
    };
    check();
  };

  let resizeTimer = 0;
  window.addEventListener(
    'resize',
    () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        measureAll();
        hubScrollY = window.scrollY;
        wakeHub();
      }, 60);
    },
    { passive: true }
  );

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (hubRaf) {
        cancelAnimationFrame(hubRaf);
        hubRaf = 0;
      }
    } else {
      hubScrollY = window.scrollY;
      wakeHub();
    }
  });

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      measureAll();
      wakeHub();
    });
  }

  const mainEl = document.querySelector('main');
  if (mainEl && 'ResizeObserver' in window) {
    let roTimer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(roTimer);
      roTimer = setTimeout(() => {
        measureAll();
      }, 80);
    });
    ro.observe(mainEl);
  }

  window.__SCROLL_HUB__ = {
    register(sub) {
      subscribers.add(sub);
      if (typeof sub.measure === 'function') sub.measure();
      wakeHub();
      return () => subscribers.delete(sub);
    },
    measure: measureAll,
    wake: wakeHub,
    whenScrollIdle,
    getScrollY: () => hubScrollY,
    isScrolling: () => performance.now() - hubLastScrollMs < 110,
  };

  // Accessible mobile menu drawer (all 5 pages)
  const navToggle = $('#nav-toggle');
  const mobileMenu = $('#mobile-menu');
  if (navToggle && mobileMenu) {
    const setMenuOpen = open => {
      mobileMenu.hidden = !open;
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      navToggle.textContent = open ? 'Close' : 'Menu';
      document.documentElement.classList.toggle('is-menu-open', open);
    };
    navToggle.addEventListener('click', () => {
      setMenuOpen(mobileMenu.hidden);
    });
    mobileMenu.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', () => setMenuOpen(false));
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !mobileMenu.hidden) {
        setMenuOpen(false);
        navToggle.focus();
      }
    });
    document.addEventListener('click', e => {
      if (!mobileMenu.hidden && !mobileMenu.contains(e.target) && !navToggle.contains(e.target)) {
        setMenuOpen(false);
      }
    });
  }

  // Header bar darkens after scrolling past top edge (via single hub, zero extra listener)
  const bar = $('.bar');
  if (bar) {
    let lastScrolled = null;
    window.__SCROLL_HUB__.register({
      name: 'header',
      tick(_, sy) {
        const s = sy > 24;
        if (s !== lastScrolled) {
          lastScrolled = s;
          bar.classList.toggle('scrolled', s);
        }
        return false;
      },
    });
  }

  // =========================================================================
  // Live percentage & Scene 4/9 Dawn WebGL mounting + Scene 3 part lines
  // =========================================================================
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
  let partsLoaded = false;

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));

  window.__HORIZON_ECHO__ = {
    setProgress(at) {
      siteState.clubAt = Math.max(0, Math.min(1, Number(at) || 0));
      horizonCtrl?.setState({ clubAt: siteState.clubAt });
    },
  };

  const makeDawnState = prog => ({
    pct: prog.ratio,
    frameDone: prog.frameDone,
    susp: prog.susp,
    steer: prog.steer,
    seat: prog.seat,
    wheels: prog.wheels,
    clubAt: siteState.clubAt,
  });

  const hasAnyBuildProgress = prog =>
    (prog.ratio || 0) > 0.0001 || (prog.frameDone || 0) > 0 || !!prog.susp || !!prog.steer || !!prog.seat || !!prog.wheels;

  const mountDawnMain = () => {
    const dawnCanvas = $('#dawn-canvas');
    if (dawnCtrl || !dawnCanvas || !window.createDawnScene || saveData || !partsLoaded) return;
    // At 0% built, fallback-0.webp is already pixel-identical to the 0% WebGL shader output;
    // skip compiling the 6-texture WebGL pipeline until real build progress > 0 (0ms scroll stall!).
    if (!hasAnyBuildProgress(siteState.buildProg)) return;
    const kind = isPhone() ? 'tall' : 'wide';
    dawnCtrl = window.createDawnScene(dawnCanvas, {
      basePath: `/img/dawn/${kind}`,
      counterKey: 'dawn',
      state: makeDawnState(siteState.buildProg),
      onReady: () => dawnCanvas.closest('.dawn')?.classList.add('has-dawn-gl'),
      onError: () => dawnCanvas.closest('.dawn')?.classList.remove('has-dawn-gl'),
    });
  };

  const mountHorizon = () => {
    const horizonCanvas = $('#horizon-canvas');
    if (horizonCtrl || !horizonCanvas || !window.createDawnScene || saveData || !partsLoaded) return;
    const kind = isPhone() ? 'tall' : 'wide';
    horizonCtrl = window.createDawnScene(horizonCanvas, {
      basePath: `/img/dawn/${kind}`,
      counterKey: 'horizon',
      skyOnly: true,
      state: makeDawnState(siteState.buildProg),
      onReady: () => horizonCanvas.closest('.horizon')?.classList.add('has-horizon-gl'),
    });
  };

  const syncDawnToLoaded = () => {
    if (dawnCtrl) dawnCtrl.setState(makeDawnState(siteState.buildProg));
    if (horizonCtrl) horizonCtrl.setState(makeDawnState(siteState.buildProg));
    if (window.__FLY_MAP__) window.__FLY_MAP__.setBuildPct(siteState.buildProg.ratio);
  };

  fetch('/data/parts.json')
    .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(({ parts }) => {
      const prog = computeProgress(parts);
      siteState.buildProg = prog;
      partsLoaded = true;
      document.querySelectorAll('[data-percent]').forEach(el => {
        el.textContent = `${prog.pct}%`;
      });

      parts.forEach(p => {
        const card = document.querySelector(`[data-part="${p.id}"]`);
        if (card) {
          card.classList.toggle('is-built', p.state === 'built');
          const line = card.querySelector('[data-part-line]');
          if (line) line.textContent = p.line;
        }
        const chip = document.querySelector(`[data-part-chip="${p.id}"]`);
        if (chip) {
          chip.classList.toggle('is-built', p.state === 'built');
        }
        const statusCell = document.querySelector(`[data-part-status="${p.id}"]`);
        if (statusCell) {
          let label = p.state === 'built' ? 'Built'
            : p.state === 'none' ? 'None'
            : p.state === 'open' ? 'Open'
            : 'Designed';
          if (p.state !== 'built' && typeof p.done === 'number' && typeof p.of === 'number' && p.of > 0) {
            label = `${p.done} of ${p.of}`;
          }
          statusCell.textContent = label;
          statusCell.classList.toggle('is-built-status', p.state === 'built');
        }
      });

      syncDawnToLoaded();
      if (dawnRequested) ensureDawn();
      if (horizonRequested) ensureHorizon();
    })
    .catch(() => {
      partsLoaded = true;
      if (dawnRequested) ensureDawn();
      if (horizonRequested) ensureHorizon();
    });

  // =========================================================================
  // Lazy script loader — loads off-screen scenes 1.5–2 screens before arrival
  // =========================================================================
  const loadedScripts = new Map();
  const loadScript = src => {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.defer = true;
      s.onload = () => resolve(true);
      s.onerror = () => reject(new Error('Failed script: ' + src));
      document.head.appendChild(s);
    });
    loadedScripts.set(src, p);
    return p;
  };

  let dawnRequested = false;
  let horizonRequested = false;

  const observeLazy = (selector, rootMargin, onNear) => {
    const el = document.querySelector(selector);
    if (!el) return;
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        entries => {
          if (entries.some(e => e.isIntersecting)) {
            io.disconnect();
            onNear();
          }
        },
        { rootMargin }
      );
      io.observe(el);
    } else {
      onNear();
    }
  };

  // Only lazy-load on the home page where these sections exist.
  // Keep scrollY === 0 first-screen bytes untouched; preload film as soon as user starts scrolling
  // or clicks a section link so animations are always ready on arrival.
  let filmLoaded = false;
  const ensureFilm = () => {
    if (filmLoaded || !$('#car')) return;
    filmLoaded = true;
    loadScript('/js/film.js').catch(() => { filmLoaded = false; });
  };
  let fireLoaded = false;
  const ensureFire = () => {
    if (fireLoaded || !$('#app')) return;
    fireLoaded = true;
    loadScript('/js/fire.js').catch(() => { fireLoaded = false; });
  };
  let buildsLoaded = false;
  const ensureBuilds = () => {
    if (buildsLoaded || !$('#builds')) return;
    buildsLoaded = true;
    loadScript('/js/builds.js').catch(() => { buildsLoaded = false; });
  };
  let flyLoaded = false;
  const ensureFly = () => {
    if (flyLoaded || !$('#fly')) return;
    flyLoaded = true;
    loadScript('/js/shapes.js')
      .then(() => loadScript('/js/fly.js'))
      .then(() => {
        window.__FLY_MAP__?.setBuildPct(siteState.buildProg.ratio);
        window.__FLY_MAP__?.setProgress(siteState.clubAt);
      })
      .catch(() => { flyLoaded = false; });
  };
  const ensureDawn = () => {
    if (!$('#dawn-canvas')) return;
    dawnRequested = true;
    // At 0% built, fallback-0.webp renders identically with zero GPU stall; only load dawn.js if progress > 0
    if (partsLoaded && !hasAnyBuildProgress(siteState.buildProg)) return;
    loadScript('/js/dawn.js')
      .then(() => {
        mountDawnMain();
        if (horizonRequested) mountHorizon();
      })
      .catch(() => {});
  };
  const ensureHorizon = () => {
    if (!$('#horizon-canvas')) return;
    horizonRequested = true;
    loadScript('/js/dawn.js')
      .then(() => mountHorizon())
      .catch(() => {});
  };
  let sponsorLoaded = false;
  const ensureSponsor = () => {
    if (sponsorLoaded || !$('#sponsor') || document.querySelector('script[src$="js/sponsor.js"]')) return;
    sponsorLoaded = true;
    loadScript('/js/sponsor.js').catch(() => { sponsorLoaded = false; });
  };

  if ($('#car')) {
    observeLazy('#car', '10% 0px', ensureFilm);
    // Warm up car film the instant user begins scrolling down from hero (0 extra first-screen bytes)
    window.__SCROLL_HUB__.register({
      name: 'film-warmup',
      tick(_, sy) {
        if (sy > 100) ensureFilm();
        return false;
      },
    });
  }
  if ($('#dawn-canvas')) observeLazy('.dawn', '120% 0px', ensureDawn);
  if ($('#horizon-canvas')) observeLazy('.horizon', '45% 0px', ensureHorizon);
  if ($('#sponsor') && !document.querySelector('script[src$="js/sponsor.js"]')) {
    observeLazy('#sponsor', '150% 0px', ensureSponsor);
  }
  if ($('#app')) observeLazy('#app', '180% 0px', ensureFire);
  if ($('#builds')) observeLazy('#builds', '150% 0px', ensureBuilds);
  if ($('#fly')) observeLazy('#fly', '200% 0px', ensureFly);

  // Immediately warm target section scripts on direct hash load or nav link click
  const warmHash = hash => {
    if (!hash) return;
    const h = hash.replace(/^#/, '');
    if (h === 'car') { ensureFilm(); ensureDawn(); }
    else if (h === 'builds') { ensureBuilds(); }
    else if (h === 'tech' || h === 'app') { ensureBuilds(); ensureFire(); ensureFly(); }
    else if (h === 'fly') { ensureBuilds(); ensureFly(); ensureFire(); }
    else if (h === 'log' || h === 'why') { ensureBuilds(); }
    else if (h === 'sponsor') { ensureBuilds(); ensureSponsor(); ensureHorizon(); }
  };

  // Drift-proof same-page anchor scrolling: lazy scripts (notably builds.js collapsing
  // the no-JS stack) can change document height right after a hash jump, clamping the
  // viewport to the bottom of the page. Watch for up to 1500ms and re-align if needed.
  const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
  let anchorCancel = null;
  const targetScrollY = el => {
    const marginTop = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const raw = el.getBoundingClientRect().top + window.scrollY - marginTop;
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    return { y: Math.max(0, Math.min(maxY, raw)), marginTop };
  };
  const jumpToHash = (hash, { updateHistory = false, instantInit = false } = {}) => {
    if (!hash || hash === '#') return false;
    let id = '';
    try { id = decodeURIComponent(hash.slice(1)); } catch { id = hash.slice(1); }
    const target = id ? document.getElementById(id) : null;
    if (!target) return false;

    if (anchorCancel) anchorCancel();
    warmHash(hash);

    if (updateHistory && location.hash !== hash) {
      try { history.pushState(null, '', hash); } catch {}
    }

    const useInstant = instantInit || reducedMotionMql.matches;
    let { y: lastY, marginTop } = targetScrollY(target);
    window.scrollTo({ top: lastY, behavior: useInstant ? 'instant' : 'smooth' });

    const start = performance.now();
    let rafId = 0;
    let stopped = false;
    let lastObservedScroll = window.scrollY;
    let settledFrames = 0;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', onKey);
      if (anchorCancel === stop) anchorCancel = null;
    };
    const onKey = e => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) stop();
    };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('keydown', onKey, { passive: true });
    anchorCancel = stop;

    const tick = now => {
      if (stopped) return;
      const elapsed = now - start;
      const cur = targetScrollY(target);
      const scrollMoved = Math.abs(window.scrollY - lastObservedScroll) > 1;
      lastObservedScroll = window.scrollY;
      settledFrames = scrollMoved ? 0 : settledFrames + 1;

      const intendedDrifted = Math.abs(cur.y - lastY) > 4;
      const actualDrifted = Math.abs(target.getBoundingClientRect().top - marginTop) > 4;

      if (intendedDrifted) {
        lastY = cur.y;
        marginTop = cur.marginTop;
        window.scrollTo({ top: lastY, behavior: 'instant' });
        settledFrames = 0;
      } else if ((useInstant || settledFrames >= 4) && actualDrifted && elapsed > 60) {
        lastY = cur.y;
        marginTop = cur.marginTop;
        window.scrollTo({ top: lastY, behavior: 'instant' });
        settledFrames = 0;
      }

      if (elapsed < 1500) {
        rafId = requestAnimationFrame(tick);
      } else {
        stop();
      }
    };
    rafId = requestAnimationFrame(tick);
    return true;
  };

  warmHash(location.hash);
  if (location.hash) {
    requestAnimationFrame(() => jumpToHash(location.hash, { instantInit: true }));
  }
  window.addEventListener('hashchange', () => {
    warmHash(location.hash);
    if (location.hash) jumpToHash(location.hash, { instantInit: true });
  });
  document.addEventListener('click', e => {
    const a = e.target?.closest?.('a[href^="#"]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href === '#') return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (jumpToHash(href, { updateHistory: true })) {
      e.preventDefault();
    }
  });

  // =========================================================================
  // Log: data/log.md (plain text only, Mach Daemon run links only)
  // =========================================================================
  const log = $('[data-log]');
  if (log) {
    fetch('/data/log.md')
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
              run: body.match(/^run:\s*(https:\/\/(?:machd\.pages\.dev|josef-ami\.github\.io\/mach-daemon-web)\/#\/run\/[\w-]+)\s*$/m)?.[1],
              words: body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^run:.*$/m, '').trim(),
            };
          });
        entries.reverse().forEach(e => {
          const n = (seen[e.date] = (seen[e.date] || 0) + 1);
          e.id = n > 1 ? `${e.date}-${n}` : e.date;
        });
        entries.reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

        const max = +log.dataset.log || Infinity;
        if (!entries.length) return;
        log.textContent = '';
        for (const e of entries.slice(0, max)) {
          const day = new Date(e.date + 'T00:00:00Z');
          const label = isNaN(day)
            ? e.date
            : day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
          const timeEl = make('time', { dateTime: e.date, textContent: label });
          const calSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          calSvg.setAttribute('class', 'entry-icon');
          calSvg.setAttribute('viewBox', '0 0 24 24');
          calSvg.setAttribute('fill', 'none');
          calSvg.setAttribute('stroke', 'currentColor');
          calSvg.setAttribute('stroke-width', '1.8');
          calSvg.setAttribute('stroke-linecap', 'round');
          calSvg.setAttribute('stroke-linejoin', 'round');
          calSvg.setAttribute('aria-hidden', 'true');
          calSvg.innerHTML = '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 10h18"/>';
          const item = make(
            'article',
            { className: 'entry' },
            make('a', { className: 'entry-date', href: '/log#' + e.id }, calSvg, timeEl),
            make('p', { className: 'entry-words', textContent: e.words })
          );
          if (max === Infinity) item.id = e.id;
          if (e.photo && /^photos\//.test(e.photo[2])) {
            item.append(make('img', { src: e.photo[2], alt: e.photo[1], loading: 'lazy' }));
          }
          if (e.run) {
            item.append(make('a', { className: 'run', href: e.run, textContent: 'See the Run' }));
          }
          log.append(item);
        }
        if (entries.length > max) {
          log.append(make('p', { className: 'more' }, make('a', { href: '/log', textContent: `All ${entries.length} Entries` })));
        }
        if (max === Infinity && location.hash) {
          document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
        }
      })
      .catch(() => {});
  }

  // =========================================================================
  // Fly with us: live club distance from Mach Daemon server
  // =========================================================================
  const count = $('#count');
  if (count) {
    fetch('/data/club.json')
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(async club => {
        const show = km => {
          const safeKm = Math.max(0, Number(km) || 0);
          count.textContent = `${Math.floor(safeKm).toLocaleString('en-GB')} of ${club.goalKm.toLocaleString('en-GB')} km`;
          const at = Math.max(0, Math.min(1, safeKm / club.goalKm));
          siteState.clubAt = at;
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
          const icon = make('img', {
            className: 'android-icon',
            src: '/img/android.svg',
            alt: '',
            width: 20,
            height: 20,
          });
          icon.setAttribute('aria-hidden', 'true');
          joinEl.replaceChildren(
            make(
              'a',
              {
                className: 'btn-app mail',
                href: club.joinPage + club.clubId,
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              icon,
              'Join the Club'
            )
          );
          if (!$('#join-note')) {
            joinEl.after(make('p', { className: 'small', id: 'join-note', textContent: 'Android only for now.' }));
          }
        }
        show(await distance(club));
      })
      .catch(() => {});
  }

  // One-tap Copy Email helper on back.html (reliable fallback where mailto: isn't configured)
  document.querySelectorAll('[data-copy-email]').forEach(btn => {
    const email = btn.getAttribute('data-copy-email') || '';
    if (!email) return;
    const orig = btn.textContent;
    let resetTimer = 0;
    btn.addEventListener('click', async () => {
      let ok = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(email);
          ok = true;
        }
      } catch {}
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = email;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      if (ok) {
        btn.textContent = 'Email Copied';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => { btn.textContent = orig; }, 2600);
      }
    });
  });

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
