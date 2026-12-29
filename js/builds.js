(() => {
  'use strict';

  // "Built Before Meghnad" (#builds): matte-black instrument with 3 numbered categories.
  // - No-JS fallback renders all 3 categories and all projects stacked vertically.
  // - When JS activates, switches categories (01 / 03, 02 / 03, 03 / 03) with Prev / Next / 01-03.
  // - Inside a category with multiple projects (The Racers), text tabs switch projects with the wipe.
  // - Strictly loads and plays ONLY the single currently visible clip.
  // - With prefers-reduced-motion: reduce, shows the still + Play Video button (never autoplays).
  // - SCARLETTE (01): horizontal drag / Left-Right arrow keys scrub currentTime smoothly;
  //   vertical touch drag still scrolls the page (touch-action: pan-y).
  // - Talos (03): falls back to talos-three-quarter.webp + SVG callouts on Save-Data or video error;
  //   4-photo strip opens larger in native <dialog id="talos-lightbox">.
  const root = document.querySelector('#builds');
  if (!root) return;

  const slides = [...root.querySelectorAll('.build-slide')];
  if (!slides.length) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));

  const counterEl = root.querySelector('[data-build-counter]');
  const prevBtn = root.querySelector('[data-build-prev]');
  const nextBtn = root.querySelector('[data-build-next]');
  const stepBtns = [...root.querySelectorAll('[data-build-go]')];
  const stageEl = root.querySelector('.builds-stage');

  const activeProjects = slides.map(() => 0);
  let activeIdx = 0;
  let nearScreen = false;
  let onScreen = false;
  let hintDismissed = false;
  let scrubCount = 0;
  let switchTimer = 0;
  let projSwitchTimer = 0;
  let talosFallback = saveData;

  const pad2 = n => String(n).padStart(2, '0');

  const setTalosFallback = on => {
    talosFallback = Boolean(on);
    const slide = root.querySelector('.build-slide-talos');
    const stage = slide?.querySelector('.talos-stage');
    if (slide) slide.classList.toggle('is-video-fallback', talosFallback);
    if (stage) stage.classList.toggle('is-video-fallback', talosFallback);
  };

  // Wire video playing/error state on every video box
  root.querySelectorAll('.build-video-box video').forEach(video => {
    const box = video.closest('.build-video-box');
    const markPlaying = () => {
      if (box && video.currentTime >= 0 && !video.paused && video.readyState >= 2) {
        box.classList.add('is-playing');
      }
    };
    video.addEventListener('playing', markPlaying);
    video.addEventListener('timeupdate', markPlaying);
    video.addEventListener('seeked', () => {
      if (box && video.readyState >= 2) box.classList.add('is-playing');
    });
    if (video.closest('.talos-stage')) {
      video.addEventListener('error', () => {
        setTalosFallback(true);
      });
      if (video.canPlayType && video.canPlayType('video/mp4') === '') {
        setTalosFallback(true);
      }
    }
  });

  if (talosFallback) {
    setTalosFallback(true);
  }

  const getVisibleVideo = () => {
    const slide = slides[activeIdx];
    if (!slide) return null;
    if (slide.classList.contains('build-slide-talos') && talosFallback) return null;
    const panels = [...slide.querySelectorAll('.build-project')];
    if (panels.length) {
      const pIdx = activeProjects[activeIdx] || 0;
      return panels[pIdx]?.querySelector('video') || null;
    }
    return slide.querySelector('video') || null;
  };

  const resetPlayBtn = video => {
    const wrap = video?.closest('.build-media-primary, .talos-video-wrap, .build-media-col');
    const btn = wrap?.querySelector('.build-play-btn');
    if (btn) {
      btn.textContent = 'Play Video';
      btn.setAttribute('aria-pressed', 'false');
    }
  };

  const ensureVideoMounted = video => {
    if (!video || !video.dataset.src) return;
    if (video.closest('.talos-stage') && talosFallback) return;
    if (!video.getAttribute('src')) {
      video.src = video.dataset.src;
      video.preload = reducedMotion ? 'metadata' : 'auto';
      video.load();
    }
  };

  const syncVisibleVideo = (opts = {}) => {
    const activeVideo = getVisibleVideo();
    // Pause every non-visible video
    root.querySelectorAll('video').forEach(v => {
      if (v !== activeVideo) {
        delete v.dataset.manualPlay;
        v.pause();
        resetPlayBtn(v);
      }
    });

    if (!activeVideo) return;
    if (reducedMotion && !activeVideo.dataset.manualPlay && !opts.forceMount) {
      activeVideo.pause();
      return;
    }

    if ((nearScreen || onScreen || opts.forceMount) && !saveData) {
      ensureVideoMounted(activeVideo);
    }

    if (onScreen && !reducedMotion && !saveData && !activeVideo.dataset.scrubbing && activeVideo.getAttribute('src')) {
      activeVideo.playbackRate = 1;
      const p = activeVideo.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else if (!activeVideo.dataset.manualPlay) {
      activeVideo.pause();
    }
  };

  const replayWipe = (el, timerKind) => {
    if (!el) return;
    if (timerKind === 'slide') clearTimeout(switchTimer);
    else clearTimeout(projSwitchTimer);

    el.classList.remove('is-settled');
    void el.offsetWidth;
    el.classList.add('is-wiping');
    const t = setTimeout(() => {
      el.classList.remove('is-wiping');
      el.classList.add('is-settled');
    }, 500);
    if (timerKind === 'slide') switchTimer = t;
    else projSwitchTimer = t;
  };

  const setProject = (slideIdx, projIdx, opts = {}) => {
    const slide = slides[slideIdx];
    if (!slide) return;
    const tabs = [...slide.querySelectorAll('[data-project-go]')];
    const panels = [...slide.querySelectorAll('.build-project[role="tabpanel"]')];
    if (!panels.length || !tabs.length) return;

    const count = panels.length;
    const target = ((projIdx % count) + count) % count;
    const changed = target !== activeProjects[slideIdx];
    activeProjects[slideIdx] = target;

    tabs.forEach((tab, i) => {
      const on = i === target;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.setAttribute('tabindex', on ? '0' : '-1');
      if (on && opts.focusTab) tab.focus();
    });

    panels.forEach((panel, i) => {
      const on = i === target;
      if (on) {
        panel.hidden = false;
        panel.classList.add('is-active');
        panel.setAttribute('aria-hidden', 'false');
        if (!reducedMotion && changed && !opts.instant) {
          replayWipe(panel, 'proj');
        } else {
          panel.classList.remove('is-wiping');
          panel.classList.add('is-settled');
        }
      } else {
        panel.classList.remove('is-active', 'is-wiping', 'is-settled');
        panel.setAttribute('aria-hidden', 'true');
        panel.hidden = true;
      }
    });

    if (slideIdx === activeIdx) {
      syncVisibleVideo();
    }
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

    slides.forEach((slide, i) => {
      const on = i === activeIdx;
      if (on) {
        slide.hidden = false;
        slide.classList.add('is-active');
        slide.setAttribute('aria-hidden', 'false');
        if (!reducedMotion && changed && !opts.instant) {
          replayWipe(slide, 'slide');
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

    syncVisibleVideo();
  };

  // Activate interactive mode and default to first category + first project in each category
  root.classList.add('is-interactive');
  slides.forEach((_, i) => setProject(i, 0, { instant: true }));
  setActive(0, { instant: true });

  prevBtn?.addEventListener('click', () => setActive(activeIdx - 1));
  nextBtn?.addEventListener('click', () => setActive(activeIdx + 1));
  stepBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const i = Number(btn.getAttribute('data-build-go'));
      if (Number.isFinite(i)) setActive(i);
    });
  });

  // Project tab click & arrow-key navigation (stops propagation so category arrows don't fire)
  slides.forEach((slide, si) => {
    const tablist = slide.querySelector('[role="tablist"]');
    if (!tablist) return;
    const tabs = [...tablist.querySelectorAll('[data-project-go]')];
    tabs.forEach((tab, pi) => {
      tab.addEventListener('click', () => setProject(si, pi));
    });
    tablist.addEventListener('keydown', e => {
      const cur = activeProjects[si] || 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setProject(si, cur + 1, { focusTab: true });
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setProject(si, cur - 1, { focusTab: true });
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setProject(si, 0, { focusTab: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setProject(si, tabs.length - 1, { focusTab: true });
      }
    });
  });

  // Keyboard arrows on #builds move between categories (yield to SCARLETTE scrub, tabs, or open dialog)
  root.addEventListener('keydown', e => {
    if (e.target && e.target.closest && e.target.closest('[data-scrub-zone], [role="tablist"], dialog')) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActive(activeIdx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive(activeIdx - 1);
    }
  });

  // Horizontal swipe OUTSIDE videos/buttons/tabs/dialog to switch categories
  if (stageEl) {
    let sx = 0;
    let sy = 0;
    let tracking = false;
    let pointerId = null;

    stageEl.addEventListener('pointerdown', e => {
      if (e.target && e.target.closest && e.target.closest('[data-scrub-zone], [role="tablist"], button, a, dialog')) return;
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
      ensureVideoMounted(video);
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
          ensureVideoMounted(video);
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
        if (!reducedMotion && onScreen && !saveData) {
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
        ensureVideoMounted(video);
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

  // Explicit Play/Pause button (shown under reduced motion) on every build video
  root.querySelectorAll('.build-play-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.build-media-primary, .talos-video-wrap, .build-media-col');
      const video = wrap?.querySelector('video');
      if (!video) return;
      ensureVideoMounted(video);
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

  // Talos 4-photo native <dialog> lightbox
  const dialog = root.querySelector('#talos-lightbox');
  const galleryDataEl = root.querySelector('#talos-gallery-data');
  let galleryItems = [];
  if (galleryDataEl) {
    try { galleryItems = JSON.parse(galleryDataEl.textContent || '[]'); } catch {}
  }
  if (dialog && galleryItems.length) {
    const lbImg = dialog.querySelector('[data-lightbox-img]');
    const lbCallouts = dialog.querySelector('[data-lightbox-callouts]');
    const lbCap = dialog.querySelector('[data-lightbox-cap]');
    const lbCount = dialog.querySelector('[data-lightbox-count]');
    const lbPrev = dialog.querySelector('[data-lightbox-prev]');
    const lbNext = dialog.querySelector('[data-lightbox-next]');
    const lbClose = dialog.querySelector('[data-lightbox-close]');
    let lbIdx = 0;
    let lbTrigger = null;

    const renderLightbox = idx => {
      const n = galleryItems.length;
      lbIdx = ((idx % n) + n) % n;
      const item = galleryItems[lbIdx];
      if (lbImg) {
        lbImg.src = item.src;
        lbImg.alt = item.alt || '';
        lbImg.width = item.width || 1300;
        lbImg.height = item.height || 882;
      }
      if (lbCallouts) lbCallouts.hidden = !item.callouts;
      if (lbCap) lbCap.textContent = item.caption || '';
      if (lbCount) lbCount.textContent = `${lbIdx + 1} / ${n}`;
    };

    const openLightbox = (idx, trigger) => {
      lbTrigger = trigger || null;
      renderLightbox(idx);
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      lbClose?.focus();
    };

    const closeLightbox = () => {
      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    };

    dialog.addEventListener('close', () => {
      if (lbTrigger && typeof lbTrigger.focus === 'function') {
        lbTrigger.focus();
      }
      lbTrigger = null;
    });

    root.querySelectorAll('[data-lightbox-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-lightbox-idx'));
        if (Number.isFinite(i)) openLightbox(i, btn);
      });
    });

    lbPrev?.addEventListener('click', () => renderLightbox(lbIdx - 1));
    lbNext?.addEventListener('click', () => renderLightbox(lbIdx + 1));
    lbClose?.addEventListener('click', closeLightbox);

    dialog.addEventListener('click', e => {
      if (e.target === dialog) closeLightbox();
    });

    dialog.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        renderLightbox(lbIdx + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        renderLightbox(lbIdx - 1);
      }
    });
  }

  // Light up "1st runner-up. IGNITION 2026, KUET" while proof photo is in view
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

  // Lazy-load ONLY the visible video source & start/stop playback strictly on screen
  if ('IntersectionObserver' in window) {
    const loadObs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        nearScreen = true;
        syncVisibleVideo();
        loadObs.disconnect();
      }
    }, { rootMargin: '120% 0px' });
    loadObs.observe(root);

    const viewObs = new IntersectionObserver(entries => {
      onScreen = entries.some(e => e.isIntersecting);
      if (onScreen) nearScreen = true;
      syncVisibleVideo();
    }, { threshold: 0.08 });
    viewObs.observe(root);
  } else {
    nearScreen = true;
    onScreen = true;
    syncVisibleVideo();
  }

  window.__BUILDS_STATE__ = {
    get activeIndex() { return activeIdx; },
    get activeProject() { return activeProjects[activeIdx] || 0; },
    get count() { return slides.length; },
    get scrubbed() { return scrubCount; },
    get onScreen() { return onScreen; },
    get talosFallback() { return talosFallback; },
    setIndex(i) { setActive(i, { instant: true }); },
    setProject(si, pi) { setProject(si, pi, { instant: true }); },
  };
})();
