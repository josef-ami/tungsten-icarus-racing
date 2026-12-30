(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tallViewport = (window.innerHeight || 0) >= 2000;
  const docEl = document.documentElement;
  if (!reducedMotion && !tallViewport) {
    docEl.classList.add('js-motion');
  }

  // =========================================================================
  // 1. One-shot scroll reveals ([data-reveal], staggered inside [data-reveal-group])
  //    Never hides content without JS, under prefers-reduced-motion, or in tall
  //    headless/crawler viewports (Googlebot WRS renders without scrolling).
  // =========================================================================
  const revealEls = [...document.querySelectorAll('[data-reveal]')];
  if (reducedMotion || tallViewport || !('IntersectionObserver' in window)) {
    revealEls.forEach(el => el.classList.add('is-revealed'));
  } else if (revealEls.length) {
    // Assign stagger delays within each [data-reveal-group]
    document.querySelectorAll('[data-reveal-group]').forEach(group => {
      const items = [...group.querySelectorAll('[data-reveal]')];
      items.forEach((el, idx) => {
        el.style.setProperty('--reveal-delay', `${Math.min(idx, 6) * 60}ms`);
      });
    });

    const revealObs = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const target = entry.target;
          if (target.hasAttribute('data-reveal-group') && target.classList.contains('press-list')) {
            target.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('is-revealed'));
          } else {
            target.classList.add('is-revealed');
          }
          revealObs.unobserve(target);
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.06 }
    );
    const pressList = document.querySelector('.press-list[data-reveal-group]');
    revealEls.forEach(el => {
      if (pressList && pressList.contains(el)) return;
      revealObs.observe(el);
    });
    if (pressList) revealObs.observe(pressList);

    // Also reveal anything already inside viewport after a short tick (e.g. direct hash load)
    requestAnimationFrame(() => {
      const vh = window.innerHeight || 900;
      for (const el of revealEls) {
        const ref = pressList && pressList.contains(el) ? pressList : el;
        const r = ref.getBoundingClientRect();
        if (r.top < vh * 0.96 && r.bottom > 0) {
          el.classList.add('is-revealed');
          revealObs.unobserve(ref);
        }
      }
    });
  }

  // =========================================================================
  // 2. Count-up on [data-count] elements (parent carries accessible aria-label)
  // =========================================================================
  const countEls = [...document.querySelectorAll('[data-count]')];
  if (!reducedMotion && countEls.length && 'IntersectionObserver' in window) {
    const animateCount = el => {
      const raw = el.getAttribute('data-count');
      const target = Number(raw);
      if (!Number.isFinite(target) || target <= 0) return;
      const startMs = performance.now();
      const dur = target <= 10 ? 520 : 880;
      const step = now => {
        const t = Math.min(1, (now - startMs) / dur);
        const eased = 1 - Math.pow(1 - t, 3);
        const val = Math.round(eased * target);
        el.textContent = String(t < 1 ? val : target);
        if (t < 1) {
          requestAnimationFrame(step);
        } else {
          el.textContent = String(target);
        }
      };
      requestAnimationFrame(step);
    };

    const countObs = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          animateCount(entry.target);
          countObs.unobserve(entry.target);
        }
      },
      { threshold: 0.25 }
    );
    countEls.forEach(el => countObs.observe(el));
  }

  // =========================================================================
  // 3. Scrollspy sliding underline on desktop nav + active mobile menu link
  //    Driven strictly through window.__SCROLL_HUB__ (zero extra scroll listeners).
  // =========================================================================
  const deskNav = document.querySelector('.bar nav');
  const mobNav = document.querySelector('.mobile-menu-nav');
  const spyIds = ['car', 'team', 'builds', 'app', 'log'];
  const targets = spyIds
    .map(id => {
      const el = document.getElementById(id);
      return el ? { id, el, top: 0 } : null;
    })
    .filter(Boolean);

  if (deskNav && targets.length && window.__SCROLL_HUB__) {
    const deskLinks = new Map();
    const mobLinks = new Map();
    deskNav.querySelectorAll('a[href^="#"]').forEach(a => {
      const id = a.getAttribute('href').slice(1);
      if (spyIds.includes(id)) deskLinks.set(id, a);
    });
    mobNav?.querySelectorAll('a[href^="#"]').forEach(a => {
      const id = a.getAttribute('href').slice(1);
      if (spyIds.includes(id)) mobLinks.set(id, a);
    });

    if (deskLinks.size) {
      const underline = document.createElement('span');
      underline.className = 'nav-spy-bar';
      underline.setAttribute('aria-hidden', 'true');
      deskNav.appendChild(underline);

      let activeId = null;
      let linkMetrics = new Map();

      const measure = () => {
        const sy = window.scrollY;
        for (const t of targets) {
          t.top = t.el.getBoundingClientRect().top + sy;
        }
        linkMetrics = new Map();
        const navRect = deskNav.getBoundingClientRect();
        for (const [id, a] of deskLinks) {
          const r = a.getBoundingClientRect();
          linkMetrics.set(id, { x: r.left - navRect.left, w: r.width });
        }
        if (activeId && linkMetrics.has(activeId)) {
          const m = linkMetrics.get(activeId);
          underline.style.transform = `translateX(${m.x.toFixed(1)}px) scaleX(${m.w.toFixed(1)})`;
        }
      };

      const setActive = id => {
        if (id === activeId) return;
        activeId = id;
        for (const [k, a] of deskLinks) {
          a.classList.toggle('is-active', k === id);
        }
        for (const [k, a] of mobLinks) {
          a.classList.toggle('is-active', k === id);
        }
        if (id && linkMetrics.has(id)) {
          const m = linkMetrics.get(id);
          underline.style.transform = `translateX(${m.x.toFixed(1)}px) scaleX(${m.w.toFixed(1)})`;
          underline.classList.add('is-visible');
        } else {
          underline.classList.remove('is-visible');
        }
      };

      window.__SCROLL_HUB__.register({
        name: 'spy',
        measure,
        tick(_, sy) {
          const probe = sy + Math.min(240, window.innerHeight * 0.3);
          let best = null;
          for (const t of targets) {
            if (probe >= t.top - 12) best = t.id;
          }
          // Hide underline when well inside the hero above #car
          if (best && targets[0] && sy + window.innerHeight * 0.22 < targets[0].top) {
            best = null;
          }
          setActive(best);
          return false;
        },
      });
    }
  }
})();
