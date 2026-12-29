(() => {
  'use strict';

  // "Built Before Meghnad" (#builds): single-build matte-black instrument.
  // - No-JS fallback renders all 3 builds as a plain vertical list.
  // - When JS activates, switches to 01 / 03, 02 / 03, 03 / 03 with a 0.5s wipe transition.
  // - Never takes over page scrolling and never auto-advances.
  // - SCARLETTE (01): horizontal drag / Left-Right arrow keys scrub currentTime smoothly;
  //   vertical touch drag still scrolls the page (touch-action: pan-y).
  const root = document.querySelector('#builds');
  if (!root) return;

  const slides = [...root.querySelectorAll('.build-slide')];
  if (!slides.length) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const counterEl = root.querySelector('[data-build-counter]');
  const prevBtn = root.querySelector('[data-build-prev]');
  const nextBtn = root.querySelector('[data-build-next]');
  const stepBtns = [...root.querySelectorAll('[data-build-go]')];
  const stageEl = root.querySelector('.builds-stage');

  let activeIdx = 0;
  let onScreen = false;
  let mediaMounted = false;
  let hintDismissed = false;
  let scrubCount = 0;
  let switchTimer = 0;

  const pad2 = n => String(n).padStart(2, '0');

  const mountVideos = () => {
    if (mediaMounted) return;
    mediaMounted = true;
    root.querySelectorAll('video[data-src]').forEach(v => {
      if (!v.getAttribute('src')) {
        v.src = v.getAttribute('data-src');
        v.preload = reducedMotion ? 'metadata' : 'auto';
        v.load();
      }
    });
  };

  const syncPlayback = () => {
    slides.forEach((slide, i) => {
      const video = slide.querySelector('video');
      if (!video) return;
      if (i === activeIdx && onScreen && !reducedMotion && mediaMounted) {
        if (!video.dataset.scrubbing) {
          video.playbackRate = 1;
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else if (!video.dataset.manualPlay) {
        video.pause();
      }
    });
  };

  const setActive = (nextIdx, opts = {}) => {
    const count = slides.length;
    const target = ((nextIdx % count) + count) % count;
    const changed = target !== activeIdx;
    activeIdx = target;

    if (counterEl) counterEl.textContent = `${pad2(activeIdx + 1)} / ${pad2(count)}`;
    stepBtns.forEach((btn, i) => {
      const on = i === activeIdx;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    clearTimeout(switchTimer);
    slides.forEach((slide, i) => {
      const on = i === activeIdx;
      if (on) {
        slide.hidden = false;
        slide.classList.add('is-active');
        slide.setAttribute('aria-hidden', 'false');
        if (!reducedMotion && changed && !opts.instant) {
          slide.classList.remove('is-settled');
          void slide.offsetWidth;
          slide.classList.add('is-wiping');
          switchTimer = setTimeout(() => {
            slide.classList.remove('is-wiping');
            slide.classList.add('is-settled');
          }, 500);
        } else {
          slide.classList.remove('is-wiping');
          slide.classList.add('is-settled');
        }
      } else {
        slide.classList.remove('is-active', 'is-wiping', 'is-settled');
        slide.setAttribute('aria-hidden', 'true');
        slide.hidden = true;
      }
    });

    if (mediaMounted) syncPlayback();
  };

  // Activate interactive mode
  root.classList.add('is-interactive');
  setActive(0, { instant: true });

  prevBtn?.addEventListener('click', () => setActive(activeIdx - 1));
  nextBtn?.addEventListener('click', () => setActive(activeIdx + 1));
  stepBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const i = Number(btn.getAttribute('data-build-go'));
      if (Number.isFinite(i)) setActive(i);
    });
  });

  // Keyboard arrows on #builds (yield to SCARLETTE clip when clip itself is focused)
  root.addEventListener('keydown', e => {
    if (e.target && e.target.closest && e.target.closest('[data-scrub-zone]')) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActive(activeIdx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive(activeIdx - 1);
    }
  });

  // Horizontal swipe OUTSIDE videos to switch builds (never hijacks vertical page scroll)
  if (stageEl) {
    let sx = 0;
    let sy = 0;
    let tracking = false;
    let pointerId = null;

    stageEl.addEventListener('pointerdown', e => {
      if (e.target && e.target.closest && e.target.closest('[data-scrub-zone], button, a')) return;
      sx = e.clientX;
      sy = e.clientY;
      tracking = true;
      pointerId = e.pointerId;
    }, { passive: true });

    stageEl.addEventListener('pointermove', e => {
      if (!tracking || e.pointerId !== pointerId) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dy) > Math.abs(dx) + 8) {
        tracking = false; // vertical scroll wins immediately
      }
    }, { passive: true });

    const endSwipe = e => {
      if (!tracking || e.pointerId !== pointerId) return;
      tracking = false;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        setActive(dx < 0 ? activeIdx + 1 : activeIdx - 1);
      }
    };
    stageEl.addEventListener('pointerup', endSwipe, { passive: true });
    stageEl.addEventListener('pointercancel', () => { tracking = false; }, { passive: true });
  }

  // SCARLETTE interactive horizontal scrub (drag to move the robot arm; vertical drag scrolls page)
  root.querySelectorAll('[data-scrub-zone]').forEach(zone => {
    const video = zone.querySelector('video');
    const hint = zone.querySelector('.build-hint');
    if (!video) return;

    const dismissHint = () => {
      if (hintDismissed || !hint) return;
      hintDismissed = true;
      hint.classList.add('is-hidden');
    };

    const syncSlider = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      zone.setAttribute('aria-valuenow', String(Math.round((video.currentTime / video.duration) * 100)));
    };

    const scrubBy = deltaSec => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      let next = (video.currentTime + deltaSec) % video.duration;
      if (next < 0) next += video.duration;
      video.currentTime = next;
      scrubCount++;
      syncSlider();
      dismissHint();
    };

    let dragging = false;
    let locked = null; // 'h' | 'v' | null
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let pid = null;

    zone.addEventListener('pointerdown', e => {
      if (e.target && e.target.closest && e.target.closest('.build-play-btn')) return;
      dragging = true;
      locked = null;
      startX = e.clientX;
      startY = e.clientY;
      startTime = video.currentTime || 0;
      pid = e.pointerId;
    }, { passive: true });

    zone.addEventListener('pointermove', e => {
      if (!dragging || e.pointerId !== pid) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (locked === null) {
        if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
          locked = 'v'; // let the page scroll normally
          dragging = false;
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          locked = 'h';
          video.dataset.scrubbing = '1';
          video.pause();
          try { zone.setPointerCapture(pid); } catch {}
          dismissHint();
        }
      }
      if (locked === 'h' && Number.isFinite(video.duration) && video.duration > 0) {
        const w = Math.max(180, zone.clientWidth || 320);
        let next = (startTime + (dx / w) * video.duration) % video.duration;
        if (next < 0) next += video.duration;
        video.currentTime = next;
        scrubCount++;
        syncSlider();
      }
    }, { passive: true });

    const releaseScrub = e => {
      if (!dragging && locked !== 'h') return;
      if (pid !== null && e.pointerId !== pid) return;
      const wasH = locked === 'h';
      dragging = false;
      locked = null;
      try { if (pid !== null) zone.releasePointerCapture(pid); } catch {}
      pid = null;
      if (wasH) {
        delete video.dataset.scrubbing;
        if (!reducedMotion && onScreen) {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      }
    };
    zone.addEventListener('pointerup', releaseScrub, { passive: true });
    zone.addEventListener('pointercancel', releaseScrub, { passive: true });

    zone.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        video.pause();
        scrubBy(0.15);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        video.pause();
        scrubBy(-0.15);
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (video.paused) {
          video.dataset.manualPlay = '1';
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } else {
          delete video.dataset.manualPlay;
          video.pause();
        }
      }
    });
  });

  // Reduced-motion explicit Play/Pause button on every build video
  root.querySelectorAll('.build-play-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const slide = btn.closest('.build-slide');
      const video = slide?.querySelector('video');
      if (!video) return;
      mountVideos();
      if (video.paused) {
        video.dataset.manualPlay = '1';
        btn.textContent = 'Pause Video';
        btn.setAttribute('aria-pressed', 'true');
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else {
        delete video.dataset.manualPlay;
        video.pause();
        btn.textContent = 'Play Video';
        btn.setAttribute('aria-pressed', 'false');
      }
    });
  });

  // Light up "1st runner-up, line follower. IGNITION 2026, KUET" while proof photo is in view
  const proofImg = root.querySelector('[data-proof-ignition]');
  const litWin = root.querySelector('[data-win-highlight]');
  if (proofImg && litWin && 'IntersectionObserver' in window) {
    const proofObs = new IntersectionObserver(entries => {
      const vis = entries.some(e => e.isIntersecting);
      litWin.classList.toggle('is-lit', vis);
    }, { threshold: 0.2 });
    proofObs.observe(proofImg);
  } else if (litWin) {
    litWin.classList.add('is-lit');
  }

  // Lazy-load video sources & start/stop playback strictly on screen
  if ('IntersectionObserver' in window) {
    const loadObs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        mountVideos();
        syncPlayback();
        loadObs.disconnect();
      }
    }, { rootMargin: '120% 0px' });
    loadObs.observe(root);

    const viewObs = new IntersectionObserver(entries => {
      onScreen = entries.some(e => e.isIntersecting);
      if (onScreen) mountVideos();
      syncPlayback();
    }, { threshold: 0.08 });
    viewObs.observe(root);
  } else {
    onScreen = true;
    mountVideos();
    syncPlayback();
  }

  window.__BUILDS_STATE__ = {
    get activeIndex() { return activeIdx; },
    get count() { return slides.length; },
    get scrubbed() { return scrubCount; },
    get onScreen() { return onScreen; },
    setIndex(i) { setActive(i, { instant: true }); },
  };
})();
