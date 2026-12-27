(() => {
  'use strict';

  // Scene 3 ("In the dark"): silent per-part videos rendered from the team's real 3D files.
  // Switched from canvas frame-scrubbing to silent MP4 clips after desktop 4x CPU throttling
  // hit 48.8 fps / 133 ms max pause (below the 50 fps / 50 ms mark).
  // Wide total: 1.58 MB. Tall total: 0.59 MB.
  const section = document.querySelector('#car');
  const video = document.querySelector('.film-video');
  const fallbackImg = document.querySelector('.film-fallback');
  const fallbackSource = document.querySelector('.film-fallback-pic source');
  if (!section || !video) return;

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));
  const stillsOnly = reducedMotion || saveData;

  const partItems = [...section.querySelectorAll('.film-part')];
  const heroHeading = section.querySelector('.film-start');

  const state = (window.__FILM_STATE__ = {
    mode: stillsOnly ? 'stills-only' : 'video',
    kind: isPhone() ? 'tall' : 'wide',
    totalClips: 7,
    activeClip: -1,
    progress: 0,
    started: false,
  });

  const PART_RANGES = [
    [0.00, 0.21], // Frame (0..21%)
    [0.21, 0.36], // Suspension
    [0.36, 0.49], // Steering
    [0.49, 0.61], // Seat
    [0.61, 0.74], // Engine
    [0.74, 0.87], // Wheels
    [0.87, 1.01], // Wings (final frame hands off cleanly to Scene 4)
  ];

  const stillUrl = (kind, idx) => `img/film/${kind}/s${idx}.webp`;
  const videoUrl = (kind, idx) => `img/film/${kind}/v${idx}.mp4`;

  // Cache section bounds so scroll handler never triggers layout reflow
  let secTop = 0;
  let secScrollable = 1;
  const measure = () => {
    secTop = section.offsetTop;
    secScrollable = Math.max(1, section.offsetHeight - window.innerHeight);
  };
  measure();

  const getProgress = () => Math.max(0, Math.min(1, (window.scrollY - secTop) / secScrollable));

  let lastPartKey = -99;
  const updateCaptions = (p, activeIdx) => {
    const showStart = p < 0.085;
    const key = (showStart ? 100 : 0) + activeIdx;
    if (key === lastPartKey) return;
    lastPartKey = key;
    if (heroHeading) heroHeading.classList.toggle('is-on', showStart);
    partItems.forEach((el, idx) => el.classList.toggle('is-on', idx === activeIdx));
  };

  const partIndexFor = p => {
    for (let i = 0; i < PART_RANGES.length; i++) {
      if (p >= PART_RANGES[i][0] && p < PART_RANGES[i][1]) return i;
    }
    return PART_RANGES.length - 1;
  };

  const setFallbackStill = (kind, idx) => {
    const url = stillUrl(kind, idx);
    if (fallbackSource) fallbackSource.srcset = stillUrl('tall', idx);
    if (fallbackImg) fallbackImg.src = url;
  };

  // Preload blobs lazily so switching between parts has zero stutter
  const clipBlobs = new Map();
  const clipUrls = new Map();
  const fetching = new Set();

  const prefetchClip = (kind, idx) => {
    if (stillsOnly || idx < 0 || idx >= 7) return;
    const key = `${kind}-${idx}`;
    if (clipUrls.has(key) || fetching.has(key)) return;
    fetching.add(key);
    fetch(videoUrl(kind, idx))
      .then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
      .then(b => {
        fetching.delete(key);
        clipBlobs.set(key, b);
        clipUrls.set(key, URL.createObjectURL(b));
      })
      .catch(() => fetching.delete(key));
  };

  const playClip = (kind, idx) => {
    state.activeClip = idx;
    if (stillsOnly) {
      setFallbackStill(kind, idx);
      video.classList.remove('is-ready');
      return;
    }
    // Keep current still updated underneath for seamless swap
    setFallbackStill(kind, idx);
    const key = `${kind}-${idx}`;
    const targetSrc = clipUrls.get(key) || videoUrl(kind, idx);
    if (video.dataset.clipKey === key) return;
    video.dataset.clipKey = key;
    video.src = targetSrc;
    video.load();
    const tryPlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    };
    video.oncanplay = () => {
      video.classList.add('is-ready');
      tryPlay();
    };
    tryPlay();
    // Warm adjacent clip quietly
    prefetchClip(kind, idx + 1);
    prefetchClip(kind, idx - 1);
  };

  let rafId = 0;
  let lastShownClip = -1;
  const sync = () => {
    rafId = 0;
    const p = getProgress();
    state.progress = p;
    const idx = partIndexFor(p);
    updateCaptions(p, idx);
    if (state.started && idx !== lastShownClip) {
      lastShownClip = idx;
      playClip(state.kind, idx);
    }
  };

  const onScroll = () => {
    if (!rafId) rafId = requestAnimationFrame(sync);
  };

  const activate = () => {
    if (state.started) return;
    state.started = true;
    if (!stillsOnly) {
      prefetchClip(state.kind, 0);
      prefetchClip(state.kind, 1);
    }
    lastShownClip = -1;
    sync();
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => {
    measure();
    const nextKind = isPhone() ? 'tall' : 'wide';
    if (nextKind !== state.kind) {
      state.kind = nextKind;
      lastShownClip = -1;
      video.dataset.clipKey = '';
    }
    onScroll();
  });

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        activate();
        io.disconnect();
      }
    }, { rootMargin: '120% 0px' });
    io.observe(section);
  } else {
    activate();
  }

  // Initial text sync without fetching any video yet
  updateCaptions(getProgress(), partIndexFor(getProgress()));
})();
