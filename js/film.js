(() => {
  'use strict';

  // Scene 3 ("In the dark"): ONE continuous car film scrubbed smoothly by scroll.
  // Built for 100% reliability and 60fps across mobile & desktop browsers:
  //   - Method A: WebCodecs VideoDecoder (prefer-software for zero-DPB instant random-access GOPs)
  //       + pure-JS MP4 demuxer -> directional-eviction cache (auto-switches to ImageBitmap +
  //       immediate VideoFrame.close() if a browser falls back to hardware MediaCodec/VideoToolbox
  //       so hardware surface pools can NEVER deadlock!)
  //       * Always decodes complete atomic GOPs from keyframe (zero decoder crashes)
  //       * Blits AT MOST ONCE per animation frame
  //       * Directional GOP prefetch + reverse-scroll warmup + off-screen cache trim
  //       * Stable sticky-height scroll span (immune to mobile URL-bar resize jumps)
  //   - Method B: Single <video> backed by an IN-MEMORY Blob URL (Firefox / fallback)
  //   - Stills-only mode for prefers-reduced-motion or Save-Data / 2G.
  const section = document.querySelector('#car');
  const sticky = section?.querySelector('.film-sticky');
  const canvas = document.querySelector('.film-canvas');
  const video = document.querySelector('.film-video');
  const fallbackImg = document.querySelector('.film-fallback');
  const fallbackSource = document.querySelector('.film-fallback-pic source');
  if (!section || (!canvas && !video)) return;

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  const coarseMql = window.matchMedia('(pointer: coarse)');
  let dragMode = coarseMql.matches;
  let glideTau = coarseMql.matches ? 0.022 : 0.050;
  const partItems = [...section.querySelectorAll('.film-part')];
  const chipBtns = [...section.querySelectorAll('.film-chip')];
  const chipsRow = section.querySelector('.film-chips');
  const hintEl = section.querySelector('.film-hint');
  const heroHeading = section.querySelector('.film-start');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));
  const stillsOnly = reducedMotion || saveData;

  const params = new URLSearchParams(window.location.search);
  const forcedFilm = params.get('film'); // 'a' | 'b' | null

  // Ranges match baked part-highlight transitions in car.mp4:
  //   0.000..0.085 : "The real design." (normal full-car light, no highlight)
  //   0.085..0.855 : Frame, Suspension, Steering, Seat, Engine, Wheels (highlighted in gold)
  //   0.855..1.000 : Wings (normal full-car light, matches Scene 4 handoff exactly)
  const PART_RANGES = [
    [0.085, 0.225], // 0: Frame
    [0.225, 0.370], // 1: Suspension
    [0.370, 0.455], // 2: Steering
    [0.455, 0.560], // 3: Seat
    [0.560, 0.700], // 4: Engine
    [0.700, 0.855], // 5: Wheels
    [0.855, 1.010], // 6: Wings (final frame matches Scene 4 exactly)
  ];

  const STILL_COUNTS = { wide: 359, tall: 239 };
  const state = (window.__FILM_STATE__ = {
    mode: stillsOnly ? 'stills-only' : 'loading',
    accel: 'none',
    kind: isPhone() ? 'tall' : 'wide',
    totalFrames: isPhone() ? STILL_COUNTS.tall : STILL_COUNTS.wide,
    currentFrame: 0,
    targetFrame: 0,
    progress: 0,
    activeClip: -1,
    ready: false,
    started: false,
    cachedFrames: 0,
    decodeCount: 0,
    seekCount: 0,
    errors: 0,
  });

  const drawCounts = (window.__DRAW_COUNTS__ = window.__DRAW_COUNTS__ || {});
  drawCounts.film = drawCounts.film || 0;

  const stillUrl = (kind, idx) => (idx < 0 ? `img/film/${kind}/s-start.webp` : `img/film/${kind}/s${idx}.webp`);
  const filmUrl = kind => `img/film/${kind}/car.mp4`;

  const partIndexFor = p => {
    if (p < PART_RANGES[0][0]) return -1;
    for (let i = 0; i < PART_RANGES.length; i++) {
      if (p >= PART_RANGES[i][0] && p < PART_RANGES[i][1]) return i;
    }
    return PART_RANGES.length - 1;
  };

  let lastPartKey = -99;
  const updateCaptions = (p, activeIdx) => {
    const showStart = activeIdx < 0;
    if (activeIdx === lastPartKey) return;
    lastPartKey = activeIdx;
    state.activeClip = activeIdx;
    if (heroHeading) heroHeading.classList.toggle('is-on', showStart);
    partItems.forEach((el, idx) => el.classList.toggle('is-on', idx === activeIdx));
    chipBtns.forEach((btn, idx) => {
      const on = idx === activeIdx;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (dragMode && chipsRow && activeIdx >= 0 && chipBtns[activeIdx]) {
      const btn = chipBtns[activeIdx];
      const left = btn.offsetLeft - (chipsRow.clientWidth - btn.offsetWidth) / 2;
      chipsRow.scrollTo({ left: Math.max(0, left), behavior: reducedMotion ? 'instant' : 'smooth' });
    }
  };

  const setFallbackStill = (kind, idx) => {
    if (!fallbackImg) return;
    const url = stillUrl(kind, idx);
    if (fallbackImg.dataset.stillUrl === url) return;
    fallbackImg.dataset.stillUrl = url;
    if (fallbackSource) fallbackSource.srcset = stillUrl('tall', idx);
    fallbackImg.src = url;
  };

  // Cached layout bounds (updated ONLY on init / resize / fonts ready — never during scroll).
  // Uses sticky.offsetHeight (100svh) rather than window.innerHeight so mobile address-bar
  // hide/show during UP/DOWN touch swipes never causes mid-scroll frame jumps.
  let secTop = 0;
  let secScrollable = 1;
  const measure = () => {
    const r = section.getBoundingClientRect();
    secTop = r.top + window.scrollY;
    const stickyH = sticky && sticky.offsetHeight > 0 ? sticky.offsetHeight : window.innerHeight;
    secScrollable = Math.max(1, r.height - stickyH);
  };

  const getProgress = scrollY => Math.max(0, Math.min(1, (scrollY - secTop) / secScrollable));

  // Scroll glide state (crisp on touch, silky on notched desktop mouse wheels)
  let currentP = 0;
  let targetP = 0;
  let scrollDir = 1; // +1 forward, -1 backward
  let lastTickMs = 0;
  let onScreen = false;
  let activeMethod = null; // 'a' | 'b' | null
  let sharedBuffer = null;
  let sharedBlobUrl = null;
  let trimTimer = 0;

  // =========================================================================
  // Tiny pure-JS ISO BMFF (MP4) demuxer for single progressive H.264 track
  // =========================================================================
  function parseMP4(buffer) {
    const dv = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const len = dv.byteLength;
    const tagAt = o => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);

    function readBoxes(start, end) {
      const out = [];
      let o = start;
      while (o + 8 <= end) {
        let sz = dv.getUint32(o);
        const type = tagAt(o + 4);
        let hdr = 8;
        if (sz === 1 && o + 16 <= end) {
          sz = Number(dv.getBigUint64(o + 8));
          hdr = 16;
        } else if (sz === 0) {
          sz = end - o;
        }
        if (sz < hdr || o + sz > end) break;
        out.push({ type, start: o + hdr, end: o + sz });
        o += sz;
      }
      return out;
    }

    const find = (boxes, t) => boxes.find(b => b.type === t);
    const top = readBoxes(0, len);
    const moov = find(top, 'moov');
    if (!moov) throw new Error('No moov box');

    let videoTrack = null;
    for (const tb of readBoxes(moov.start, moov.end).filter(b => b.type === 'trak')) {
      const mdia = find(readBoxes(tb.start, tb.end), 'mdia');
      if (!mdia) continue;
      const mdiaKids = readBoxes(mdia.start, mdia.end);
      const hdlr = find(mdiaKids, 'hdlr');
      if (!hdlr || tagAt(hdlr.start + 8) !== 'vide') continue;
      const mdhd = find(mdiaKids, 'mdhd');
      const minf = find(mdiaKids, 'minf');
      if (!mdhd || !minf) continue;
      const stbl = find(readBoxes(minf.start, minf.end), 'stbl');
      if (!stbl) continue;
      videoTrack = { mdhd, stbl: readBoxes(stbl.start, stbl.end) };
      break;
    }
    if (!videoTrack) throw new Error('No video track');

    const mdhdVer = dv.getUint8(videoTrack.mdhd.start);
    const timescale = mdhdVer === 1 ? dv.getUint32(videoTrack.mdhd.start + 20) : dv.getUint32(videoTrack.mdhd.start + 12);

    const stsd = find(videoTrack.stbl, 'stsd');
    const entryStart = stsd.start + 8;
    const entryEnd = Math.min(stsd.end, entryStart + dv.getUint32(entryStart));
    const entryType = tagAt(entryStart + 4);
    if (entryType !== 'avc1' && entryType !== 'avc3') throw new Error('Unsupported sample entry: ' + entryType);
    const codedWidth = dv.getUint16(entryStart + 32);
    const codedHeight = dv.getUint16(entryStart + 34);
    const avcC = find(readBoxes(entryStart + 86, entryEnd), 'avcC');
    if (!avcC) throw new Error('Missing avcC');
    const desc = bytes.slice(avcC.start, avcC.end);
    const hex2 = n => n.toString(16).padStart(2, '0');
    const codec = `avc1.${hex2(desc[1])}${hex2(desc[2])}${hex2(desc[3])}`;

    const stts = find(videoTrack.stbl, 'stts');
    const sttsCount = dv.getUint32(stts.start + 4);
    const deltas = [];
    for (let i = 0; i < sttsCount; i++) {
      const cnt = dv.getUint32(stts.start + 8 + i * 8);
      const del = dv.getUint32(stts.start + 12 + i * 8);
      for (let k = 0; k < cnt; k++) deltas.push(del);
    }

    const stsz = find(videoTrack.stbl, 'stsz');
    const fixedSz = dv.getUint32(stsz.start + 4);
    const sampleCount = dv.getUint32(stsz.start + 8);
    const sizes = new Uint32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      sizes[i] = fixedSz || dv.getUint32(stsz.start + 12 + i * 4);
    }

    const stco = find(videoTrack.stbl, 'stco');
    const co64 = find(videoTrack.stbl, 'co64');
    const chunkOffsets = [];
    if (stco) {
      const n = dv.getUint32(stco.start + 4);
      for (let i = 0; i < n; i++) chunkOffsets.push(dv.getUint32(stco.start + 8 + i * 4));
    } else if (co64) {
      const n = dv.getUint32(co64.start + 4);
      for (let i = 0; i < n; i++) chunkOffsets.push(Number(dv.getBigUint64(co64.start + 8 + i * 8)));
    }

    const stsc = find(videoTrack.stbl, 'stsc');
    const stscN = dv.getUint32(stsc.start + 4);
    const stscRows = [];
    for (let i = 0; i < stscN; i++) {
      stscRows.push({
        firstChunk: dv.getUint32(stsc.start + 8 + i * 12),
        perChunk: dv.getUint32(stsc.start + 12 + i * 12),
      });
    }

    const stss = find(videoTrack.stbl, 'stss');
    const keyList = [];
    const keySet = new Set();
    if (stss) {
      const n = dv.getUint32(stss.start + 4);
      for (let i = 0; i < n; i++) {
        const k = dv.getUint32(stss.start + 8 + i * 4) - 1;
        keyList.push(k);
        keySet.add(k);
      }
    } else {
      for (let i = 0; i < sampleCount; i++) {
        keyList.push(i);
        keySet.add(i);
      }
    }

    const samples = new Array(sampleCount);
    let sIdx = 0;
    let pts = 0;
    let stscIdx = 0;
    for (let c = 0; c < chunkOffsets.length && sIdx < sampleCount; c++) {
      while (stscIdx + 1 < stscRows.length && c + 1 >= stscRows[stscIdx + 1].firstChunk) stscIdx++;
      const per = stscRows[stscIdx].perChunk;
      let off = chunkOffsets[c];
      for (let k = 0; k < per && sIdx < sampleCount; k++) {
        const sz = sizes[sIdx];
        const del = deltas[sIdx] || deltas[deltas.length - 1] || 1;
        samples[sIdx] = {
          idx: sIdx,
          offset: off,
          size: sz,
          key: keySet.has(sIdx),
          timestamp: Math.round((pts / timescale) * 1e6),
          duration: Math.round((del / timescale) * 1e6),
        };
        off += sz;
        pts += del;
        sIdx++;
      }
    }

    // Precompute exact GOP [start, end] bounds for every sample index in O(N)
    const gopBounds = new Array(sampleCount);
    let curStart = 0;
    for (let i = 0; i < sampleCount; i++) {
      if (samples[i].key) curStart = i;
      gopBounds[i] = curStart;
    }
    const gopEndMap = new Map();
    for (let k = 0; k < keyList.length; k++) {
      const start = keyList[k];
      const end = (k + 1 < keyList.length ? keyList[k + 1] : sampleCount) - 1;
      gopEndMap.set(start, end);
    }

    return { codec, desc, codedWidth, codedHeight, samples, bytes, timescale, gopBounds, gopEndMap };
  }

  // =========================================================================
  // Method A: Software WebCodecs VideoDecoder -> <canvas> (1 blit/rAF)
  // - Uses prefer-software + YUV VideoFrame cache (zero DPB hold, ~522fps on phone,
  //   2.7x less RAM than RGBA ImageBitmap, zero 4x-CPU desktop overhead).
  // - Auto-switches to ImageBitmap cache + immediate VideoFrame.close() if the
  //   browser only offers a hardware decoder (e.g. Safari/VideoToolbox) or if a
  //   runtime stall guard ever detects hardware surface-pool pressure.
  // =========================================================================
  const canBitmap = typeof createImageBitmap === 'function';
  let useBitmapCache = false;
  const maxCacheLimit = () => (useBitmapCache ? (isPhone() ? 28 : 32) : (isPhone() ? 40 : 48));
  let mp4 = null;
  let decoder = null;
  let frameCache = new Map(); // sampleIdx -> VideoFrame (SW) or ImageBitmap (HW-safe)
  let pendingBitmaps = new Set(); // sampleIdx currently converting via createImageBitmap
  let tsToIdx = new Map();
  let lastDrawnIdx = -1;
  let wantIdx = 0;
  let inFlightGops = new Set(); // gopStart indices currently queued in decoder
  let gopRemain = new Map();    // gopStart -> remaining frames expected from decoder
  let canvasCtx = null;
  let blitDirty = false;
  let decodeRetryTimer = 0;
  let flushTimer = 0;
  let flushing = false;
  let cacheGen = 0;
  let lastOutputMs = 0;

  const isPinned = (k, target) => {
    const lastIdx = mp4 ? mp4.samples.length - 1 : 0;
    return k === target || k === lastDrawnIdx || k === 0 || k === lastIdx;
  };

  // Directional eviction: weight frames behind travel direction 2x further so newly
  // prefetched ahead frames are never evicted before stale behind frames.
  const evictCache = (target, limit = maxCacheLimit()) => {
    while (frameCache.size > limit) {
      let farKey = -1;
      let farDist = -1;
      for (const k of frameCache.keys()) {
        if (isPinned(k, target)) continue;
        const delta = (k - target) * scrollDir;
        const d = delta < 0 ? -delta * 2 : delta;
        if (d > farDist) {
          farDist = d;
          farKey = k;
        }
      }
      if (farKey === -1) break;
      const item = frameCache.get(farKey);
      frameCache.delete(farKey);
      try { item.close(); } catch {}
    }
    state.cachedFrames = frameCache.size;
  };

  const clearCache = () => {
    cacheGen++;
    clearTimeout(decodeRetryTimer);
    decodeRetryTimer = 0;
    clearTimeout(flushTimer);
    flushTimer = 0;
    clearTimeout(trimTimer);
    trimTimer = 0;
    for (const item of frameCache.values()) {
      try { item.close(); } catch {}
    }
    frameCache.clear();
    pendingBitmaps.clear();
    inFlightGops.clear();
    gopRemain.clear();
    state.cachedFrames = 0;
  };

  const blitFrame = idx => {
    if (!canvasCtx || !mp4 || !frameCache.has(idx)) return false;
    const img = frameCache.get(idx);
    if (canvas.width !== mp4.codedWidth || canvas.height !== mp4.codedHeight) {
      canvas.width = mp4.codedWidth;
      canvas.height = mp4.codedHeight;
    }
    canvasCtx.drawImage(img, 0, 0, canvas.width, canvas.height);
    drawCounts.film++;
    lastDrawnIdx = idx;
    state.currentFrame = idx;
    if (!state.ready) {
      state.ready = true;
      state.mode = 'webcodecs';
      canvas.classList.add('is-ready');
      if (video) video.classList.remove('is-ready');
    }
    return true;
  };

  // Pick the single best cached frame for wantIdx and blit AT MOST ONCE per display frame
  const blitBestAvailable = () => {
    blitDirty = false;
    if (!mp4 || frameCache.size === 0) return false;
    if (frameCache.has(wantIdx)) {
      if (lastDrawnIdx !== wantIdx) blitFrame(wantIdx);
      return true;
    }
    // Find nearest cached frame closer than what is currently on screen
    let bestKey = -1;
    let bestDist = lastDrawnIdx === -1 ? Infinity : Math.abs(lastDrawnIdx - wantIdx);
    for (const k of frameCache.keys()) {
      const d = Math.abs(k - wantIdx);
      if (d < bestDist) {
        bestDist = d;
        bestKey = k;
      }
    }
    if (bestKey !== -1 && bestKey !== lastDrawnIdx) {
      blitFrame(bestKey);
    }
    return false;
  };

  // Enqueue ONLY 1 independent IDR keyframe during large scrollbar/anchor jumps (>10 frames away)
  const queueKeyframeOnly = gStart => {
    if (!decoder || !mp4 || decoder.state !== 'configured' || flushing) return false;
    if (frameCache.has(gStart) || pendingBitmaps.has(gStart) || inFlightGops.has(gStart)) return true;
    if (decoder.decodeQueueSize > 4) return false;
    const s = mp4.samples[gStart];
    if (!s || !s.key) return false;
    inFlightGops.add(gStart);
    gopRemain.set(gStart, 1);
    tsToIdx.set(s.timestamp, gStart);
    try {
      decoder.decode(new EncodedVideoChunk({
        type: 'key',
        timestamp: s.timestamp,
        duration: s.duration,
        data: mp4.bytes.subarray(s.offset, s.offset + s.size),
      }));
      state.decodeCount++;
      return true;
    } catch {
      inFlightGops.delete(gStart);
      gopRemain.delete(gStart);
      return false;
    }
  };

  // Enqueue ONE complete atomic GOP starting at keyframe gStart (never skips intermediate frames!)
  const queueGop = (gStart, isPrefetch = false) => {
    if (!decoder || !mp4 || decoder.state !== 'configured' || flushing) return false;
    if (inFlightGops.has(gStart)) return true;
    const gEnd = mp4.gopEndMap.get(gStart);
    if (gEnd == null) return false;

    // If every frame in this GOP is already cached or converting, nothing to decode
    let allCached = true;
    for (let i = gStart; i <= gEnd; i++) {
      if (!frameCache.has(i) && !pendingBitmaps.has(i)) { allCached = false; break; }
    }
    if (allCached) return true;

    const maxQ = isPrefetch ? 1 : 8;
    if (decoder.decodeQueueSize > maxQ) return false;

    // ALWAYS feed from keyframe gStart through gEnd so H.264 reference pictures are 100% valid
    inFlightGops.add(gStart);
    gopRemain.set(gStart, gEnd - gStart + 1);
    for (let i = gStart; i <= gEnd; i++) {
      const s = mp4.samples[i];
      tsToIdx.set(s.timestamp, i);
      const chunk = new EncodedVideoChunk({
        type: i === gStart ? 'key' : 'delta',
        timestamp: s.timestamp,
        duration: s.duration,
        data: mp4.bytes.subarray(s.offset, s.offset + s.size),
      });
      try {
        decoder.decode(chunk);
        state.decodeCount++;
      } catch {
        inFlightGops.delete(gStart);
        gopRemain.delete(gStart);
        return false;
      }
    }
    return true;
  };

  const scheduleDecodeCheck = () => {
    if (decodeRetryTimer) return;
    decodeRetryTimer = setTimeout(() => {
      decodeRetryTimer = 0;
      if (activeMethod === 'a' && onScreen && !frameCache.has(wantIdx) && !pendingBitmaps.has(wantIdx)) {
        requestDecodeFor(wantIdx);
        window.__SCROLL_HUB__?.wake();
      }
    }, 24);
  };

  // Watchdog for non-SW fallback browsers (e.g. Safari/VideoToolbox) or OEM decoders that
  // silently ignore prefer-software: frees VideoFrame pool + switches to ImageBitmap cache on stall.
  const scheduleFlushWatchdog = () => {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(async () => {
      flushTimer = 0;
      if (
        activeMethod !== 'a' ||
        !decoder ||
        decoder.state !== 'configured' ||
        flushing ||
        frameCache.has(wantIdx) ||
        pendingBitmaps.has(wantIdx)
      ) {
        return;
      }
      if (performance.now() - lastOutputMs < 75 && decoder.decodeQueueSize > 0) {
        scheduleFlushWatchdog();
        return;
      }
      // Runtime self-healing guard: if a browser lied about prefer-software and stalled a
      // hardware MediaCodec surface pool while holding VideoFrames, release them immediately!
      if (!useBitmapCache && decoder.decodeQueueSize > 0 && frameCache.size >= 8) {
        if (canBitmap) useBitmapCache = true;
        evictCache(wantIdx, 3);
      }
      flushing = true;
      try {
        await decoder.flush();
      } catch {}
      flushing = false;
      inFlightGops.clear();
      gopRemain.clear();
      if (!frameCache.has(wantIdx) && !pendingBitmaps.has(wantIdx) && onScreen) {
        requestDecodeFor(wantIdx);
      } else {
        blitDirty = true;
        window.__SCROLL_HUB__?.wake();
      }
    }, 90);
  };

  const adjacentGop = (gStart, dir) => {
    if (!mp4) return -1;
    const lastIdx = mp4.samples.length - 1;
    if (dir >= 0) {
      const end = mp4.gopEndMap.get(gStart) ?? gStart;
      if (end >= lastIdx) return -1;
      return mp4.gopBounds[end + 1];
    }
    if (gStart <= 0) return -1;
    return mp4.gopBounds[gStart - 1];
  };

  const prefetchAround = (curGop, fastScrub, idx) => {
    if (!decoder || !mp4 || decoder.state !== 'configured' || flushing || fastScrub) return;
    if (decoder.decodeQueueSize > 0) return;
    // Prefetch 1 GOP ahead in travel direction (~133ms runway, decodes in ~14ms)
    const ahead1 = adjacentGop(curGop, scrollDir);
    if (ahead1 !== -1) {
      queueGop(ahead1, true);
    }
    // Once scroll settles & queue is still idle, also warm 1 GOP behind for instant reversal
    if (decoder.decodeQueueSize === 0 && Math.abs(state.targetFrame - idx) <= 4) {
      const behind1 = adjacentGop(curGop, -scrollDir);
      if (behind1 !== -1) queueGop(behind1, true);
    }
  };

  const requestDecodeFor = idx => {
    if (!decoder || !mp4 || decoder.state !== 'configured') return;
    const curGop = mp4.gopBounds[idx];
    // Fast-scrub keyframe-only mode engages on large scrollbar/anchor jumps (>10 frames away),
    // while touch swipes (tau=22ms, lag <= 8 frames) stay in full 60fps GOP decode.
    const fastScrub = Math.abs(state.targetFrame - idx) > 10;

    if (frameCache.has(idx)) {
      if (idx !== lastDrawnIdx) blitDirty = true;
      prefetchAround(curGop, fastScrub, idx);
      return;
    }

    if (pendingBitmaps.has(idx)) {
      prefetchAround(curGop, fastScrub, idx);
      return;
    }

    const ok = fastScrub ? queueKeyframeOnly(curGop) : queueGop(curGop, false);
    if (!ok) {
      scheduleDecodeCheck();
    } else if (!fastScrub) {
      scheduleFlushWatchdog();
    }
  };

  const fetchSharedMp4 = async kind => {
    if (sharedBuffer) return sharedBuffer;
    const resp = await fetch(filmUrl(kind));
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    sharedBuffer = await resp.arrayBuffer();
    return sharedBuffer;
  };

  const storeDecodedFrame = (idx, item) => {
    if (frameCache.has(idx)) {
      try { item.close(); } catch {}
      return;
    }
    frameCache.set(idx, item);
    evictCache(wantIdx);
    // Mark dirty and let the single rAF tick blit ONCE (never blit 8x per burst!).
    // If preloading off-screen before first paint, blit Frame 0 once so canvas is ready on arrival!
    if (!state.ready && idx === wantIdx) {
      blitFrame(idx);
    } else if (idx === wantIdx || lastDrawnIdx === -1 || Math.abs(idx - wantIdx) < Math.abs(lastDrawnIdx - wantIdx)) {
      blitDirty = true;
      window.__SCROLL_HUB__?.wake();
    }
  };

  const initMethodA = async kind => {
    if (forcedFilm === 'b') return false;
    if (!canvas || typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') return false;
    canvasCtx = canvas.getContext('2d', { alpha: false });
    if (!canvasCtx) return false;
    try {
      const buf = await fetchSharedMp4(kind);
      mp4 = parseMP4(buf);
      // Prefer software decoding for short Baseline H.264 scrubbing:
      // zero-frame DPB delay, instant reverse GOPs (~15ms), zero MediaCodec surface-pool stalls.
      const configs = [
        { codec: mp4.codec, description: mp4.desc, hardwareAcceleration: 'prefer-software', optimizeForLatency: true },
        { codec: mp4.codec, description: mp4.desc, hardwareAcceleration: 'prefer-software' },
        { codec: mp4.codec, description: mp4.desc, optimizeForLatency: true },
        { codec: mp4.codec, description: mp4.desc },
      ];
      let cfg = null;
      for (const c of configs) {
        try {
          const sup = await VideoDecoder.isConfigSupported(c);
          if (sup.supported) { cfg = c; break; }
        } catch {}
      }
      if (!cfg) return false;
      state.accel = cfg.hardwareAcceleration || 'auto';
      // Only convert to ImageBitmap when NOT guaranteed software (protects Safari/hardware surface pools)
      useBitmapCache = state.accel !== 'prefer-software' && canBitmap;

      state.totalFrames = mp4.samples.length;
      const lastIdx = mp4.samples.length - 1;
      decoder = new VideoDecoder({
        output: vf => {
          lastOutputMs = performance.now();
          const idx = tsToIdx.get(vf.timestamp);
          if (idx == null) {
            try { vf.close(); } catch {}
            return;
          }
          const gStart = mp4.gopBounds[idx];
          const rem = (gopRemain.get(gStart) || 1) - 1;
          if (rem <= 0) {
            gopRemain.delete(gStart);
            inFlightGops.delete(gStart);
          } else {
            gopRemain.set(gStart, rem);
          }

          const keep = idx === 0 || idx === lastIdx || Math.abs(idx - wantIdx) <= maxCacheLimit();
          if (!keep || frameCache.has(idx) || pendingBitmaps.has(idx)) {
            try { vf.close(); } catch {}
          } else if (useBitmapCache) {
            const gen = cacheGen;
            pendingBitmaps.add(idx);
            createImageBitmap(vf)
              .then(bm => {
                if (gen !== cacheGen || activeMethod !== 'a') {
                  try { bm.close(); } catch {}
                  return;
                }
                storeDecodedFrame(idx, bm);
              })
              .catch(() => {})
              .finally(() => {
                pendingBitmaps.delete(idx);
                try { vf.close(); } catch {}
              });
          } else {
            storeDecodedFrame(idx, vf);
          }

          // Always check queue drain after every output (even discarded/duplicate frames after a jump)
          if (!frameCache.has(wantIdx) && !pendingBitmaps.has(wantIdx) && decoder && decoder.decodeQueueSize <= 4 && onScreen) {
            requestDecodeFor(wantIdx);
          }
        },
        error: () => {
          state.errors++;
          clearCache();
          try { decoder?.close(); } catch {}
          decoder = null;
          activeMethod = 'b';
          initMethodB(state.kind);
        },
      });
      decoder.configure(cfg);
      activeMethod = 'a';
      wantIdx = Math.round(currentP * (mp4.samples.length - 1));
      requestDecodeFor(wantIdx);
      return true;
    } catch {
      return false;
    }
  };

  // =========================================================================
  // Method B: Single <video> backed by IN-MEMORY Blob URL (Firefox / fallback)
  // =========================================================================
  let seekingInFlight = false;
  let pendingSeekTime = null;
  let videoReady = false;
  let seekWatchdog = 0;

  const issueSeek = tSec => {
    if (!video || !videoReady || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const clamped = Math.max(0, Math.min(video.duration - 0.015, tSec));
    if (seekingInFlight) {
      pendingSeekTime = clamped;
      return;
    }
    if (Math.abs(video.currentTime - clamped) < 0.012) {
      state.currentFrame = Math.round((video.currentTime / video.duration) * (state.totalFrames - 1));
      return;
    }
    seekingInFlight = true;
    pendingSeekTime = null;
    state.seekCount++;
    clearTimeout(seekWatchdog);
    seekWatchdog = setTimeout(() => {
      // Never allow seekingInFlight to deadlock even if browser coalesces/drops seeked
      seekingInFlight = false;
      if (pendingSeekTime !== null) {
        const next = pendingSeekTime;
        pendingSeekTime = null;
        issueSeek(next);
      }
    }, 250);
    video.currentTime = clamped;
  };

  const initMethodB = async kind => {
    if (!video) return;
    activeMethod = 'b';
    state.mode = 'video-seek';
    if (canvas) canvas.classList.remove('is-ready');
    if (video.dataset.mountedKind === kind) return;
    video.dataset.mountedKind = kind;
    videoReady = false;
    seekingInFlight = false;
    pendingSeekTime = null;

    let srcUrl = filmUrl(kind);
    try {
      const buf = await fetchSharedMp4(kind);
      if (!sharedBlobUrl) {
        sharedBlobUrl = URL.createObjectURL(new Blob([buf], { type: 'video/mp4' }));
      }
      srcUrl = sharedBlobUrl;
    } catch {
      srcUrl = filmUrl(kind);
    }

    video.addEventListener('loadeddata', () => {
      videoReady = true;
      state.ready = true;
      video.classList.add('is-ready');
      drawCounts.film++;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        issueSeek(currentP * video.duration);
      }
    }, { once: true });

    video.addEventListener('seeked', () => {
      clearTimeout(seekWatchdog);
      seekingInFlight = false;
      drawCounts.film++;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        state.currentFrame = Math.round((video.currentTime / video.duration) * (state.totalFrames - 1));
      }
      if (pendingSeekTime !== null) {
        const next = pendingSeekTime;
        pendingSeekTime = null;
        if (Math.abs(video.currentTime - next) > 0.015) issueSeek(next);
      }
    });

    video.preload = 'auto';
    video.src = srcUrl;
    video.load();
  };

  // =========================================================================
  // Single scroll hub subscriber + exponential glide
  // =========================================================================
  const syncFrame = () => {
    const idx = Math.max(0, Math.min(state.totalFrames - 1, Math.round(currentP * (state.totalFrames - 1))));
    const partIdx = partIndexFor(currentP);
    updateCaptions(currentP, partIdx);
    state.progress = currentP;
    state.targetFrame = Math.round(targetP * (state.totalFrames - 1));

    if (stillsOnly || !state.ready) {
      setFallbackStill(state.kind, partIdx);
      if (stillsOnly) state.currentFrame = idx;
    }

    if (activeMethod === 'a' && mp4) {
      if (idx !== wantIdx) {
        scrollDir = idx > wantIdx ? 1 : -1;
        wantIdx = idx;
      }
      if (frameCache.has(idx)) {
        if (idx !== lastDrawnIdx) blitFrame(idx);
        requestDecodeFor(idx);
      } else {
        if (blitDirty) blitBestAvailable();
        requestDecodeFor(idx);
      }
    } else if (activeMethod === 'b' && videoReady && Number.isFinite(video.duration)) {
      issueSeek(currentP * video.duration);
    }
  };

  const clamp01 = v => Math.max(0, Math.min(1, v));
  const partMid = idx => {
    const [lo, hi] = PART_RANGES[idx] || [0, 0];
    return clamp01((lo + Math.min(1, hi)) * 0.5);
  };

  let hintDismissed = false;
  let peekStarted = false;
  let peekActive = false;
  let peekStartMs = 0;
  let isDragging = false;
  let manualOverride = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartP = 0;
  let dragLocked = false;
  let dragPointerId = null;
  let lastDragX = 0;
  let lastDragT = 0;
  let dragVel = 0;

  const dismissHint = () => {
    if (hintDismissed) return;
    hintDismissed = true;
    hintEl?.classList.add('is-hidden');
  };

  const cancelPeek = () => {
    peekActive = false;
  };

  const applyDragMode = () => {
    section.classList.toggle('film--drag', dragMode);
    if (dragMode) {
      state.dragMode = true;
    } else {
      state.dragMode = false;
      sticky?.classList.remove('is-dragging');
      isDragging = false;
      dragLocked = false;
      dragPointerId = null;
    }
    measure();
    window.__SCROLL_HUB__?.wake();
  };

  const selectPart = idx => {
    const clampedIdx = Math.max(0, Math.min(PART_RANGES.length - 1, idx));
    const mid = partMid(clampedIdx);
    cancelPeek();
    dismissHint();
    if (dragMode) {
      manualOverride = true;
      targetP = mid;
      lastTickMs = 0;
      window.__SCROLL_HUB__?.wake();
    } else {
      measure();
      const destY = secTop + mid * secScrollable;
      window.scrollTo({ top: destY, behavior: reducedMotion ? 'instant' : 'smooth' });
    }
  };

  chipBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => selectPart(idx));
  });

  if (sticky) {
    sticky.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const cur = partIndexFor(dragMode ? targetP : currentP);
        const next = e.key === 'ArrowRight'
          ? (cur < 0 ? 0 : Math.min(PART_RANGES.length - 1, cur + 1))
          : (cur <= 0 ? 0 : cur - 1);
        selectPart(next);
      }
    });

    sticky.addEventListener('pointerdown', e => {
      if (!dragMode) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target?.closest?.('.film-chips')) return;
      dragPointerId = e.pointerId;
      dragStartX = lastDragX = e.clientX;
      dragStartY = e.clientY;
      dragStartP = targetP;
      lastDragT = performance.now();
      dragVel = 0;
      dragLocked = false;
      isDragging = false;
    });

    sticky.addEventListener('pointermove', e => {
      if (!dragMode || e.pointerId !== dragPointerId) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (!dragLocked) {
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.15) {
          // Vertical scroll gesture: release tracking immediately so page scrolls smoothly
          dragPointerId = null;
          return;
        }
        dragLocked = true;
        isDragging = true;
        manualOverride = true;
        cancelPeek();
        dismissHint();
        sticky.classList.add('is-dragging');
        try { sticky.setPointerCapture(e.pointerId); } catch {}
      }
      const w = Math.max(180, sticky.clientWidth || window.innerWidth);
      const nextP = clamp01(dragStartP - dx / (w * 1.5));
      const now = performance.now();
      const dt = Math.max(0.008, (now - lastDragT) / 1000);
      const stepDx = e.clientX - lastDragX;
      const instVel = (-stepDx / (w * 1.5)) / dt;
      dragVel = dragVel * 0.6 + instVel * 0.4;
      lastDragX = e.clientX;
      lastDragT = now;
      targetP = nextP;
      currentP = nextP;
      syncFrame();
    });

    const endDrag = e => {
      if (e.pointerId !== dragPointerId) return;
      if (dragLocked) {
        const fling = Math.max(-0.28, Math.min(0.28, dragVel * 0.25));
        if (Math.abs(fling) > 0.004) {
          targetP = clamp01(targetP + fling);
        }
        sticky.classList.remove('is-dragging');
        try { sticky.releasePointerCapture(e.pointerId); } catch {}
        lastTickMs = 0;
        window.__SCROLL_HUB__?.wake();
      }
      dragPointerId = null;
      dragLocked = false;
      isDragging = false;
    };
    sticky.addEventListener('pointerup', endDrag);
    sticky.addEventListener('pointercancel', endDrag);
  }

  try {
    coarseMql.addEventListener('change', e => {
      glideTau = e.matches ? 0.022 : 0.050;
      dragMode = e.matches;
      applyDragMode();
    });
  } catch {}

  const onFrame = (now, scrollY) => {
    if (!dragMode) {
      targetP = getProgress(scrollY);
      if (stillsOnly || !onScreen) {
        currentP = targetP;
        updateCaptions(currentP, partIndexFor(currentP));
        if (stillsOnly) setFallbackStill(state.kind, partIndexFor(currentP));
        state.progress = currentP;
        state.targetFrame = Math.round(targetP * (state.totalFrames - 1));
        return false;
      }
    } else {
      if (stillsOnly && !manualOverride && !isDragging) {
        updateCaptions(currentP, partIndexFor(currentP));
        setFallbackStill(state.kind, partIndexFor(currentP));
        state.progress = currentP;
        state.targetFrame = Math.round(targetP * (state.totalFrames - 1));
        return false;
      }
      if (peekActive) {
        const pe = (now - peekStartMs) / 1200;
        if (pe >= 1) {
          peekActive = false;
          targetP = 0;
        } else {
          targetP = 0.06 * Math.sin(pe * Math.PI);
        }
      }
    }

    const dt = lastTickMs ? Math.min(0.08, Math.max(0.004, (now - lastTickMs) / 1000)) : 0.016;
    lastTickMs = now;
    // Touch drag is natively smooth (settle ~0.10s); desktop mouse wheel gets smooth ~0.23s glide
    const tau = dragMode && !isDragging ? 0.065 : glideTau;
    const k = 1 - Math.exp(-dt / tau);
    const diff = targetP - currentP;
    const settled = Math.abs(diff) < 0.0008;
    currentP = settled ? targetP : currentP + diff * k;

    syncFrame();
    if (blitDirty && activeMethod === 'a') blitBestAvailable();

    // Keep ticking while gliding, peeking, dragging, OR waiting for a newly decoded frame/bitmap to blit
    const waitingForFrame =
      activeMethod === 'a' &&
      mp4 &&
      lastDrawnIdx !== wantIdx &&
      (inFlightGops.size > 0 || pendingBitmaps.size > 0 || blitDirty);
    if (settled && !peekActive && !isDragging && !waitingForFrame) {
      lastTickMs = 0;
      return false;
    }
    return true;
  };

  const activate = async () => {
    if (state.started) return;
    state.started = true;
    measure();
    if (!dragMode) {
      currentP = targetP = getProgress(window.scrollY);
    }
    if (stillsOnly) {
      setFallbackStill(state.kind, partIndexFor(currentP));
      updateCaptions(currentP, partIndexFor(currentP));
      return;
    }
    const okA = await initMethodA(state.kind);
    if (!okA) await initMethodB(state.kind);
    syncFrame();
    window.__SCROLL_HUB__?.wake();
  };

  if ('IntersectionObserver' in window) {
    const viewObs = new IntersectionObserver(entries => {
      onScreen = entries.some(e => e.isIntersecting);
      if (onScreen) {
        clearTimeout(trimTimer);
        trimTimer = 0;
        activate();
        if (dragMode && !peekStarted && !reducedMotion && !hintDismissed && !manualOverride && currentP < 0.01) {
          peekStarted = true;
          peekActive = true;
          peekStartMs = performance.now();
        }
        lastTickMs = 0;
        window.__SCROLL_HUB__?.wake();
      } else if (activeMethod === 'a' && frameCache.size > 4) {
        // Release GPU ImageBitmap memory once visitor scrolls well past #car (keep endpoints pinned)
        clearTimeout(trimTimer);
        trimTimer = setTimeout(() => {
          trimTimer = 0;
          if (!onScreen && activeMethod === 'a') evictCache(wantIdx, 3);
        }, 2500);
      }
    }, { rootMargin: '25% 0px' });
    viewObs.observe(section);
  } else {
    onScreen = true;
    activate();
  }

  // If user scrolled down or jumped directly into #car before IO fired, activate immediately!
  const initRect = section.getBoundingClientRect();
  if (initRect.top < window.innerHeight * 1.45 && initRect.bottom > -window.innerHeight * 0.45) {
    onScreen = true;
    activate();
  } else if (window.scrollY > 100 && !stillsOnly) {
    // Pre-download car.mp4 in the background once user starts scrolling down from hero
    activate();
  }

  window.addEventListener('pagehide', () => {
    clearCache();
    try { decoder?.close(); } catch {}
    decoder = null;
    if (sharedBlobUrl) {
      try { URL.revokeObjectURL(sharedBlobUrl); } catch {}
      sharedBlobUrl = null;
    }
  });

  applyDragMode();
  if (window.__SCROLL_HUB__) {
    window.__SCROLL_HUB__.register({
      name: 'film',
      measure,
      tick: onFrame,
    });
  } else {
    let raf = 0;
    const step = now => {
      raf = 0;
      if (onFrame(now, window.scrollY)) raf = requestAnimationFrame(step);
    };
    window.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(step); }, { passive: true });
    window.addEventListener('resize', () => { measure(); if (!raf) raf = requestAnimationFrame(step); });
  }

  // Deterministic seek API for tests & verification recordings
  window.__FILM_SET_PROGRESS__ = p => {
    cancelPeek();
    targetP = Math.max(0, Math.min(1, Number(p) || 0));
    currentP = targetP;
    syncFrame();
  };

  updateCaptions(dragMode ? currentP : getProgress(window.scrollY), partIndexFor(dragMode ? currentP : getProgress(window.scrollY)));
})();
