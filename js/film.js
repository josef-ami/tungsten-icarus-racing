(() => {
  'use strict';

  // Scene 3 ("In the dark"): ONE continuous car film scrubbed smoothly by scroll.
  // Built for 100% reliability and 60fps across all browsers & CPUs:
  //   - Method A: WebCodecs VideoDecoder + pure-JS MP4 demuxer -> <canvas>
  //       * Always decodes complete atomic GOPs from keyframe (never skips a keyframe -> zero decoder crashes)
  //       * Blits AT MOST ONCE per animation frame (never blits 8 frames synchronously in decoder.output)
  //       * Auto-recovers when decodeQueue drains + DPB flush watchdog so final frame never freezes
  //       * Directional GOP lookahead prefetch so smooth scrolling hits RAM cache at 60fps
  //   - Method B: Single <video> backed by an IN-MEMORY Blob URL (instant frame-accurate seeking on
  //       Firefox, Safari, non-WebCodecs browsers, and servers without Range support; zero double download;
  //       guarded seek with 250ms watchdog so seekingInFlight can never deadlock).
  //   - Stills-only mode for prefers-reduced-motion or Save-Data / 2G.
  const section = document.querySelector('#car');
  const canvas = document.querySelector('.film-canvas');
  const video = document.querySelector('.film-video');
  const fallbackImg = document.querySelector('.film-fallback');
  const fallbackSource = document.querySelector('.film-fallback-pic source');
  if (!section || (!canvas && !video)) return;

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));
  const stillsOnly = reducedMotion || saveData;

  const params = new URLSearchParams(window.location.search);
  const forcedFilm = params.get('film'); // 'a' | 'b' | null

  const partItems = [...section.querySelectorAll('.film-part')];
  const heroHeading = section.querySelector('.film-start');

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
  };

  const setFallbackStill = (kind, idx) => {
    if (!fallbackImg) return;
    const url = stillUrl(kind, idx);
    if (fallbackImg.dataset.stillUrl === url) return;
    fallbackImg.dataset.stillUrl = url;
    if (fallbackSource) fallbackSource.srcset = stillUrl('tall', idx);
    fallbackImg.src = url;
  };

  // Cached layout bounds (updated ONLY on init / resize / fonts ready — never during scroll)
  let secTop = 0;
  let secScrollable = 1;
  const measure = () => {
    const r = section.getBoundingClientRect();
    secTop = r.top + window.scrollY;
    secScrollable = Math.max(1, r.height - window.innerHeight);
  };

  const getProgress = scrollY => Math.max(0, Math.min(1, (scrollY - secTop) / secScrollable));

  // Scroll glide state (settles 99% within ~0.26s)
  let currentP = 0;
  let targetP = 0;
  let scrollDir = 1; // +1 forward, -1 backward
  let lastTickMs = 0;
  let onScreen = false;
  let activeMethod = null; // 'a' | 'b' | null
  let sharedBuffer = null;
  let sharedBlobUrl = null;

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
  // Method A: Atomic-GOP WebCodecs VideoDecoder -> <canvas> (1 blit per rAF)
  // =========================================================================
  const MAX_CACHE = isPhone() ? 32 : 48;
  let mp4 = null;
  let decoder = null;
  let frameCache = new Map(); // sampleIdx -> VideoFrame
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

  const evictCache = target => {
    while (frameCache.size > MAX_CACHE) {
      let farKey = -1;
      let farDist = -1;
      for (const k of frameCache.keys()) {
        if (k === target || k === lastDrawnIdx) continue;
        const d = Math.abs(k - target);
        if (d > farDist) {
          farDist = d;
          farKey = k;
        }
      }
      if (farKey === -1) break;
      const vf = frameCache.get(farKey);
      frameCache.delete(farKey);
      try { vf.close(); } catch {}
    }
    state.cachedFrames = frameCache.size;
  };

  const clearCache = () => {
    clearTimeout(decodeRetryTimer);
    clearTimeout(flushTimer);
    for (const vf of frameCache.values()) {
      try { vf.close(); } catch {}
    }
    frameCache.clear();
    inFlightGops.clear();
    gopRemain.clear();
    state.cachedFrames = 0;
  };

  const blitFrame = idx => {
    if (!canvasCtx || !mp4 || !frameCache.has(idx)) return false;
    const vf = frameCache.get(idx);
    if (canvas.width !== mp4.codedWidth || canvas.height !== mp4.codedHeight) {
      canvas.width = mp4.codedWidth;
      canvas.height = mp4.codedHeight;
    }
    canvasCtx.drawImage(vf, 0, 0, canvas.width, canvas.height);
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

  // Enqueue ONLY 1 independent IDR keyframe during rapid scrolling/jumping (8x less decode work!)
  const queueKeyframeOnly = gStart => {
    if (!decoder || !mp4 || decoder.state !== 'configured' || flushing) return false;
    if (frameCache.has(gStart) || inFlightGops.has(gStart)) return true;
    if (decoder.decodeQueueSize > 3) return false;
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

    // If every frame in this GOP is already cached, nothing to decode
    let allCached = true;
    for (let i = gStart; i <= gEnd; i++) {
      if (!frameCache.has(i)) { allCached = false; break; }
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
      if (activeMethod === 'a' && onScreen && !frameCache.has(wantIdx)) {
        requestDecodeFor(wantIdx);
        window.__SCROLL_HUB__?.wake();
      }
    }, 28);
  };

  const scheduleFlushWatchdog = () => {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(async () => {
      if (
        activeMethod !== 'a' ||
        !decoder ||
        decoder.state !== 'configured' ||
        flushing ||
        frameCache.has(wantIdx) ||
        decoder.decodeQueueSize > 0
      ) {
        return;
      }
      flushing = true;
      try {
        await decoder.flush();
      } catch {}
      flushing = false;
      inFlightGops.clear();
      gopRemain.clear();
      if (!frameCache.has(wantIdx) && onScreen) {
        requestDecodeFor(wantIdx);
      } else {
        blitDirty = true;
        window.__SCROLL_HUB__?.wake();
      }
    }, 80);
  };

  const requestDecodeFor = idx => {
    if (!decoder || !mp4 || decoder.state !== 'configured') return;
    if (frameCache.has(idx)) {
      if (idx !== lastDrawnIdx) blitDirty = true;
      // Opportunistically prefetch adjacent GOP silently when queue is completely idle & velocity is low
      if (decoder.decodeQueueSize === 0 && !flushing && Math.abs(state.targetFrame - idx) <= 8) {
        const curGop = mp4.gopBounds[idx];
        const curEnd = mp4.gopEndMap.get(curGop) ?? idx;
        const nextIdx = scrollDir >= 0
          ? Math.min(mp4.samples.length - 1, curEnd + 1)
          : Math.max(0, curGop - 1);
        const adjGop = mp4.gopBounds[nextIdx];
        if (adjGop !== curGop) queueGop(adjGop, true);
      }
      return;
    }

    const gStart = mp4.gopBounds[idx];
    // Fast-scrub mode: while gliding fast (> 10 frames away from scroll target), decode ONLY
    // the 1-frame IDR keyframe instead of 8 frames so VideoDecoder never builds a backlog!
    const fastScrub = Math.abs(state.targetFrame - idx) > 10;
    const ok = fastScrub ? queueKeyframeOnly(gStart) : queueGop(gStart, false);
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

  const initMethodA = async kind => {
    if (forcedFilm === 'b') return false;
    if (!canvas || typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') return false;
    canvasCtx = canvas.getContext('2d', { alpha: false });
    if (!canvasCtx) return false;
    try {
      const buf = await fetchSharedMp4(kind);
      mp4 = parseMP4(buf);
      let cfg = { codec: mp4.codec, description: mp4.desc, hardwareAcceleration: 'prefer-hardware', optimizeForLatency: true };
      let sup = await VideoDecoder.isConfigSupported(cfg);
      if (!sup.supported) {
        cfg = { codec: mp4.codec, description: mp4.desc, optimizeForLatency: true };
        sup = await VideoDecoder.isConfigSupported(cfg);
      }
      if (!sup.supported) {
        cfg = { codec: mp4.codec, description: mp4.desc };
        sup = await VideoDecoder.isConfigSupported(cfg);
      }
      if (!sup.supported) return false;

      state.totalFrames = mp4.samples.length;
      decoder = new VideoDecoder({
        output: vf => {
          const idx = tsToIdx.get(vf.timestamp);
          if (idx == null) {
            vf.close();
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

          if (Math.abs(idx - wantIdx) > MAX_CACHE) {
            vf.close();
          } else if (frameCache.has(idx)) {
            vf.close();
          } else {
            frameCache.set(idx, vf);
            evictCache(wantIdx);
          // Mark dirty and let the single rAF tick blit ONCE (never blit 8x per burst!).
          // If preloading off-screen before first paint, blit Frame 0 once so canvas is ready on arrival!
          if (!state.ready && idx === wantIdx) {
            blitFrame(idx);
          } else if (idx === wantIdx || lastDrawnIdx === -1 || Math.abs(idx - wantIdx) < Math.abs(lastDrawnIdx - wantIdx)) {
            blitDirty = true;
            window.__SCROLL_HUB__?.wake();
          }
          }

          // If queue drained and our target still isn't cached, decode it immediately
          if (!frameCache.has(wantIdx) && decoder && decoder.decodeQueueSize <= 4 && onScreen) {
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
  // Method B: Single <video> backed by IN-MEMORY Blob URL (Firefox / Safari / fallback)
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
        // Prefetch adjacent GOP silently when queue is idle
        requestDecodeFor(idx);
      } else {
        if (blitDirty) blitBestAvailable();
        requestDecodeFor(idx);
      }
    } else if (activeMethod === 'b' && videoReady && Number.isFinite(video.duration)) {
      issueSeek(currentP * video.duration);
    }
  };

  const onFrame = (now, scrollY) => {
    targetP = getProgress(scrollY);
    if (stillsOnly || !onScreen) {
      currentP = targetP;
      updateCaptions(currentP, partIndexFor(currentP));
      if (stillsOnly) setFallbackStill(state.kind, partIndexFor(currentP));
      state.progress = currentP;
      state.targetFrame = Math.round(targetP * (state.totalFrames - 1));
      return false;
    }

    const dt = lastTickMs ? Math.min(0.08, Math.max(0.004, (now - lastTickMs) / 1000)) : 0.016;
    lastTickMs = now;
    // Settle ~99% within 0.26s
    const k = 1 - Math.exp(-dt / 0.056);
    const diff = targetP - currentP;
    const settled = Math.abs(diff) < 0.0008;
    currentP = settled ? targetP : currentP + diff * k;

    syncFrame();
    if (blitDirty && activeMethod === 'a') blitBestAvailable();

    // Keep ticking while gliding OR while waiting for a newly decoded frame to blit
    const waitingForFrame = activeMethod === 'a' && mp4 && lastDrawnIdx !== wantIdx && (inFlightGops.size > 0 || blitDirty);
    if (settled && !waitingForFrame) {
      lastTickMs = 0;
      return false;
    }
    return true;
  };

  const activate = async () => {
    if (state.started) return;
    state.started = true;
    measure();
    currentP = targetP = getProgress(window.scrollY);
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
        activate();
        lastTickMs = 0;
        window.__SCROLL_HUB__?.wake();
      }
    }, { rootMargin: '18% 0px' });
    viewObs.observe(section);
  } else {
    onScreen = true;
    activate();
  }

  // If user scrolled down or jumped directly into #car before IO fired, activate immediately!
  const initRect = section.getBoundingClientRect();
  if (initRect.top < window.innerHeight * 1.25 && initRect.bottom > -window.innerHeight * 0.2) {
    onScreen = true;
    activate();
  } else if (window.scrollY > 100 && !stillsOnly) {
    // Pre-download car.mp4 in the background once user starts scrolling down from hero
    activate();
  }

  window.addEventListener('pagehide', () => {
    clearCache();
    if (sharedBlobUrl) {
      try { URL.revokeObjectURL(sharedBlobUrl); } catch {}
      sharedBlobUrl = null;
    }
  });

  measure();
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
    targetP = Math.max(0, Math.min(1, Number(p) || 0));
    currentP = targetP;
    syncFrame();
  };

  updateCaptions(getProgress(window.scrollY), partIndexFor(getProgress(window.scrollY)));
})();
