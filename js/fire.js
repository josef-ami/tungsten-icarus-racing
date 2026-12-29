(() => {
  'use strict';

  // Scene 6A ("The fire"): Mach Daemon Envelope (g-g diagram) + optional tilt/move interaction (4b)
  // + continuous shrink-to-ember scroll handoff onto Dhaka in Scene 6B.
  // Zero layout reads during scroll or rAF; dirty-rect clear on bridge canvas; resumes cleanly on scroll back.
  const section = document.querySelector('#app');
  const plotEl = document.querySelector('.fire-plot');
  const canvas = document.querySelector('.fire-canvas');
  const fallbackImg = document.querySelector('.fire-fallback');
  const bridge = document.querySelector('#fire-bridge');
  const takeWrap = document.querySelector('#fire-take');
  const takeBtn = document.querySelector('#fire-take-btn');
  const promptEl = document.querySelector('#fire-prompt');
  const axisTop = document.querySelector('[data-axis="acc"]');
  const axisRight = document.querySelector('[data-axis="cor"]');
  const axisBottom = document.querySelector('[data-axis="brk"]');

  if (!section || !canvas || !plotEl) return;
  const ctx = canvas.getContext('2d');
  const bridgeCtx = bridge ? bridge.getContext('2d') : null;
  if (!ctx) return;

  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn && (conn.saveData || ['slow-2g', '2g'].includes(conn.effectiveType)));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const disableMotion = reducedMotion || saveData;

  const urlParams = new URLSearchParams(location.search);
  let emberStyle = urlParams.get('ember') === 'b' ? 'b' : 'a';

  const MAX_G = 1.0;
  const PLAY_SECONDS = 13.5;
  const TAKE_SECONDS = 15.0;
  const GRAVITY = 9.80665;
  const DEADZONE = 0.015;

  let points = null;
  let dataState = 'idle'; // idle | loading | ready | fallback
  let inView = false;
  let playProgress = 0; // 0..1
  let playStart = 0;
  let hasPlayed = false;
  let handoff = 0; // 0..1 scroll collapse & glide to Dhaka

  // Section 4b state (never stored, never sent)
  let taking = false;
  let takeMode = 'none'; // none | calibrating | sensor | pointer
  let userTrace = [];
  let calibSamples = [];
  let calibStart = 0;
  let baseline = null;
  let smoothX = 0;
  let smoothY = 0;
  let lastMotionAt = 0;
  let sensorFallbackTimer = 0;
  let takeDrawStart = 0;
  let takeFinished = false;
  let pointerTarget = null;
  let keyVec = { x: 0, y: 0 };
  let keysDown = new Set();

  const drawCounts = (window.__DRAW_COUNTS__ = window.__DRAW_COUNTS__ || {});
  drawCounts.fire = drawCounts.fire || 0;

  let rafId = 0;

  // Cached layout & canvas dimensions — updated ONLY in measureHandoff (ZERO layout thrashing during scroll/rAF!)
  let canvasW = 380;
  let canvasH = 380;
  let canvasDpr = 1.5;
  let bridgeW = 1;
  let bridgeH = 1;
  let appBottomDoc = 0;
  let mapTopDoc = 0;
  let canvasDocCenterX = 0;
  let canvasDocCenterY = 0;
  let vhCached = window.innerHeight;
  let vwCached = window.innerWidth;
  let prevBridgeBox = null;

  const setPrompt = msg => {
    if (promptEl && promptEl.textContent !== msg) promptEl.textContent = msg;
  };

  const setFallbackVisible = showFallback => {
    if (fallbackImg) fallbackImg.style.opacity = showFallback ? '1' : '0';
    canvas.style.opacity = showFallback ? '0' : '1';
  };

  const validatePoints = raw => {
    if (!Array.isArray(raw) || raw.length < 2) return null;
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      if (!Array.isArray(p) || p.length !== 2) return null;
      const x = Number(p[0]);
      const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      out.push([x, y]);
    }
    return out;
  };

  const measureHandoff = () => {
    vhCached = window.innerHeight;
    vwCached = window.innerWidth;
    const sy = window.scrollY;
    const ar = section.getBoundingClientRect();
    appBottomDoc = ar.bottom + sy;
    const mapEl = document.querySelector('.fly-map-wrap');
    mapTopDoc = mapEl ? mapEl.getBoundingClientRect().top + sy : appBottomDoc + 400;
    const cr = canvas.getBoundingClientRect();
    canvasDocCenterX = cr.left + cr.width * 0.5;
    canvasDocCenterY = cr.top + cr.height * 0.5 + sy;

    canvasDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvasW = Math.max(1, Math.round((cr.width || 380) * canvasDpr));
    canvasH = Math.max(1, Math.round((cr.height || 380) * canvasDpr));
    if (canvas.width !== canvasW || canvas.height !== canvasH) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    }

    // Bridge canvas at 1x DPR (soft radial orb — 4x fewer pixels than 2x DPR, zero visual loss)
    if (bridge && bridgeCtx) {
      const bw = Math.max(1, Math.round(vwCached));
      const bh = Math.max(1, Math.round(vhCached));
      if (bridge.width !== bw || bridge.height !== bh) {
        bridge.width = bw;
        bridge.height = bh;
        prevBridgeBox = null;
      }
      bridgeW = bw;
      bridgeH = bh;
    }
  };
  measureHandoff();

  const loadData = () => {
    if (dataState !== 'idle') return;
    dataState = 'loading';
    fetch('data/fire.json')
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(raw => {
        const clean = validatePoints(raw);
        if (!clean) throw new Error('invalid fire data');
        points = clean;
        dataState = 'ready';
        if (disableMotion) {
          setFallbackVisible(true);
          return;
        }
        measureHandoff();
        setFallbackVisible(false);
        syncHandoff(window.scrollY);
        drawCanvas(window.scrollY);
        if (inView) wake();
      })
      .catch(() => {
        dataState = 'fallback';
        setFallbackVisible(true);
        if (takeWrap) takeWrap.hidden = true;
      });
  };

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const warmColor = (heat, isVersionA) => {
    const h = clamp(heat, 0, 1);
    const coolR = isVersionA ? 92 : 112;
    const coolG = isVersionA ? 40 : 50;
    const coolB = isVersionA ? 18 : 24;
    if (h < 0.62) {
      const t = h / 0.62;
      return [
        Math.round(lerp(coolR, 255, t)),
        Math.round(lerp(coolG, 180, t)),
        Math.round(lerp(coolB, 107, t)),
      ];
    }
    const t = (h - 0.62) / 0.38;
    return [
      255,
      Math.round(lerp(180, 241, t)),
      Math.round(lerp(107, 220, t)),
    ];
  };

  // Dirty-check axis DOM style writes
  const lastAxisState = new WeakMap();
  const updateAxes = (lat, lon, fadeOut = 1) => {
    const accHeat = clamp((lon - 0.08) / 0.32, 0, 1);
    const brkHeat = clamp((-lon - 0.10) / 0.52, 0, 1);
    const corHeat = clamp((Math.abs(lat) - 0.10) / 0.48, 0, 1);

    const styleAxis = (el, heat) => {
      if (!el) return;
      const op = ((0.52 + heat * 0.46) * fadeOut).toFixed(2);
      const col = heat > 0.08 ? `rgb(${warmColor(0.28 + heat * 0.72, true).join(',')})` : '';
      const prev = lastAxisState.get(el);
      if (prev && prev.op === op && prev.col === col) return;
      lastAxisState.set(el, { op, col });
      el.style.opacity = op;
      el.style.color = col;
    };
    styleAxis(axisTop, accHeat);
    styleAxis(axisBottom, brkHeat);
    styleAxis(axisRight, corHeat);
  };

  const drawTrace = (pts, maxIdx, opts = {}) => {
    if (!pts || pts.length < 1 || maxIdx < 0) return { x: 0, y: 0, lat: 0, lon: 0 };
    const {
      cx, cy, rad, dpr,
      shrink = 1,
      alpha = 1,
      style = emberStyle,
      drawHead = true,
      coolLen = style === 'a' ? 76 : 112,
      dimmed = false,
    } = opts;
    const isA = style === 'a';
    const end = Math.min(pts.length - 1, Math.floor(maxIdx));

    if (!dimmed && alpha > 0.15) {
      ctx.save();
      ctx.strokeStyle = `rgba(232, 234, 237, ${(0.055 * alpha * shrink).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 0.9 * dpr);
      ctx.beginPath();
      ctx.moveTo(cx - rad * 0.92 * shrink, cy);
      ctx.lineTo(cx + rad * 0.92 * shrink, cy);
      ctx.moveTo(cx, cy - rad * 0.92 * shrink);
      ctx.lineTo(cx, cy + rad * 0.92 * shrink);
      ctx.stroke();
      ctx.restore();
    }

    const scale = (rad * shrink) / MAX_G;
    const px = p => cx + p[0] * scale;
    const py = p => cy - p[1] * scale;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (end >= 1) {
      ctx.beginPath();
      ctx.moveTo(px(pts[0]), py(pts[0]));
      for (let i = 1; i <= end; i++) ctx.lineTo(px(pts[i]), py(pts[i]));

      const glowW = (isA ? 9 : 18) * dpr * Math.max(0.35, shrink);
      const coreW = (isA ? 1.9 : 2.5) * dpr * Math.max(0.45, shrink);

      ctx.strokeStyle = `rgba(${isA ? '92,40,18' : '124,56,26'}, ${((isA ? 0.22 : 0.28) * alpha).toFixed(3)})`;
      ctx.lineWidth = glowW;
      ctx.stroke();

      ctx.strokeStyle = `rgba(${isA ? '118,52,24' : '142,66,30'}, ${((isA ? 0.72 : 0.80) * alpha).toFixed(3)})`;
      ctx.lineWidth = coreW;
      ctx.stroke();

      const tailStart = Math.max(0, end - coolLen);
      const segs = isA ? 10 : 14;
      const span = end - tailStart;
      if (span >= 1) {
        for (let s = 0; s < segs; s++) {
          const i0 = tailStart + Math.floor((s / segs) * span);
          const i1 = tailStart + Math.floor(((s + 1) / segs) * span);
          if (i1 <= i0) continue;
          const u = (s + 0.5) / segs;
          let heat = Math.pow(u, isA ? 1.55 : 1.15);
          if (!isA) {
            const gMag = Math.hypot(pts[i1][0], pts[i1][1]);
            heat = clamp(heat + gMag * 0.14 * u, 0, 1);
          }
          const [r, g, b] = warmColor(heat, isA);
          ctx.beginPath();
          ctx.moveTo(px(pts[i0]), py(pts[i0]));
          for (let k = i0 + 1; k <= i1; k++) ctx.lineTo(px(pts[k]), py(pts[k]));
          ctx.strokeStyle = `rgba(${r},${g},${b},${(alpha * (0.14 + heat * 0.18)).toFixed(3)})`;
          ctx.lineWidth = glowW * (0.72 + heat * 0.45);
          ctx.stroke();

          ctx.strokeStyle = `rgba(${r},${g},${b},${(alpha * (0.42 + heat * 0.56)).toFixed(3)})`;
          ctx.lineWidth = coreW * (0.9 + heat * 0.25);
          ctx.stroke();
        }
      }
    }

    const head = pts[end];
    const hx = px(head);
    const hy = py(head);

    if (drawHead) {
      const hr = (isA ? 14 : 24) * dpr * (shrink < 0.35 ? 1.0 + (0.35 - shrink) * 1.4 : 1);
      const grad = ctx.createRadialGradient(hx, hy, 0.5, hx, hy, hr);
      grad.addColorStop(0, `rgba(255, 241, 220, ${(0.98 * alpha).toFixed(3)})`);
      grad.addColorStop(isA ? 0.20 : 0.24, `rgba(255, 180, 107, ${((isA ? 0.56 : 0.68) * alpha).toFixed(3)})`);
      grad.addColorStop(0.58, `rgba(170, 82, 34, ${((isA ? 0.16 : 0.24) * alpha).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(92, 40, 18, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(hx, hy, hr, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 241, 220, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(hx, hy, (isA ? 2.4 : 3.2) * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    return { x: hx, y: hy, lat: head[0], lon: head[1] };
  };

  let lastBridgeDisplay = false;
  let lastHandoffEmber = 1;
  const drawBridgeEmber = (t, scrollY) => {
    if (!bridge || !bridgeCtx) return;
    if (t <= 0.36 || t >= 0.99 || disableMotion) {
      if (prevBridgeBox) {
        bridgeCtx.clearRect(prevBridgeBox.x, prevBridgeBox.y, prevBridgeBox.w, prevBridgeBox.h);
        prevBridgeBox = null;
      }
      if (lastBridgeDisplay) {
        bridge.style.display = 'none';
        lastBridgeDisplay = false;
      }
      if (lastHandoffEmber !== 1) {
        lastHandoffEmber = 1;
        window.__FLY_MAP__?.setHandoffEmberAlpha(1);
      }
      return;
    }

    if (!lastBridgeDisplay) {
      bridge.style.display = 'block';
      lastBridgeDisplay = true;
    }

    // Dirty-rect clear: erase ONLY previous orb+tail region instead of full viewport
    if (prevBridgeBox) {
      bridgeCtx.clearRect(prevBridgeBox.x, prevBridgeBox.y, prevBridgeBox.w, prevBridgeBox.h);
    } else {
      bridgeCtx.clearRect(0, 0, bridgeW, bridgeH);
    }

    // Pure cached arithmetic — ZERO getBoundingClientRect() during scroll!
    const sy = typeof scrollY === 'number' ? scrollY : window.scrollY;
    const startX = canvasDocCenterX;
    const startY = Math.max(108, canvasDocCenterY - sy);
    const dhaka = window.__FLY_MAP__?.getDhakaViewportPos?.(sy) || {
      x: vwCached * 0.22,
      y: vhCached * 0.72,
    };

    const u = clamp((t - 0.36) / 0.62, 0, 1);
    const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    const ctrlX = lerp(startX, dhaka.x, 0.32);
    const ctrlY = lerp(startY, dhaka.y, 0.42);
    const inv = 1 - ease;
    const ex = inv * inv * startX + 2 * inv * ease * ctrlX + ease * ease * dhaka.x;
    const ey = inv * inv * startY + 2 * inv * ease * ctrlY + ease * ease * dhaka.y;

    let minX = ex - 24, maxX = ex + 24, minY = ey - 24, maxY = ey + 24;

    for (let k = 8; k >= 1; k--) {
      const ut = Math.max(0, ease - k * 0.022);
      const it = 1 - ut;
      const tx = it * it * startX + 2 * it * ut * ctrlX + ut * ut * dhaka.x;
      const ty = it * it * startY + 2 * it * ut * ctrlY + ut * ut * dhaka.y;
      if (tx - 6 < minX) minX = tx - 6;
      if (tx + 6 > maxX) maxX = tx + 6;
      if (ty - 6 < minY) minY = ty - 6;
      if (ty + 6 > maxY) maxY = ty + 6;
      const a = (1 - k / 9) * 0.30;
      bridgeCtx.fillStyle = `rgba(255, 180, 107, ${a.toFixed(3)})`;
      bridgeCtx.beginPath();
      bridgeCtx.arc(tx, ty, 2.3 - k * 0.19, 0, Math.PI * 2);
      bridgeCtx.fill();
    }

    const r = 18;
    const g = bridgeCtx.createRadialGradient(ex, ey, 0.5, ex, ey, r);
    g.addColorStop(0, 'rgba(255, 241, 220, 0.98)');
    g.addColorStop(0.22, 'rgba(255, 180, 107, 0.58)');
    g.addColorStop(0.58, 'rgba(170, 82, 34, 0.18)');
    g.addColorStop(1, 'rgba(92, 40, 18, 0)');
    bridgeCtx.fillStyle = g;
    bridgeCtx.beginPath();
    bridgeCtx.arc(ex, ey, r, 0, Math.PI * 2);
    bridgeCtx.fill();

    bridgeCtx.fillStyle = '#FFF1DC';
    bridgeCtx.beginPath();
    bridgeCtx.arc(ex, ey, 2.8, 0, Math.PI * 2);
    bridgeCtx.fill();

    const bx = Math.max(0, Math.floor(minX - 2));
    const by = Math.max(0, Math.floor(minY - 2));
    prevBridgeBox = {
      x: bx,
      y: by,
      w: Math.min(bridgeW - bx, Math.ceil(maxX - bx + 4)),
      h: Math.min(bridgeH - by, Math.ceil(maxY - by + 4)),
    };

    const arrAlpha = clamp((u - 0.86) / 0.14, 0, 1);
    if (Math.abs(arrAlpha - lastHandoffEmber) > 0.02) {
      lastHandoffEmber = arrAlpha;
      window.__FLY_MAP__?.setHandoffEmberAlpha(arrAlpha);
    }
    if (u >= 0.94) window.__FLY_MAP__?.triggerFlight?.();
  };

  const drawCanvas = scrollY => {
    if (dataState !== 'ready' || disableMotion) return;
    const w = canvasW, h = canvasH, dpr = canvasDpr;
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const rad = Math.min(w, h) * 0.44;

    const shrinkU = clamp(handoff / 0.46, 0, 1);
    const shrink = 1 - shrinkU * shrinkU * 0.98;
    const hidePlotHead = handoff > 0.38;
    const axisFade = clamp(1 - handoff / 0.32, 0, 1);

    let lastPt = { lat: 0, lon: 0 };
    if (taking) {
      drawTrace(points, points.length - 1, {
        cx, cy, rad, dpr, shrink, alpha: 0.19, dimmed: true, drawHead: false,
      });
      if (userTrace.length >= 1) {
        lastPt = drawTrace(userTrace, userTrace.length - 1, {
          cx, cy, rad, dpr, shrink, alpha: hidePlotHead ? 0.3 : 1, drawHead: !hidePlotHead, coolLen: 140,
        });
      } else {
        lastPt = drawTrace([[smoothX, smoothY]], 0, {
          cx, cy, rad, dpr, shrink, alpha: hidePlotHead ? 0.3 : 1, drawHead: !hidePlotHead,
        });
      }
    } else {
      const idx = Math.min(points.length - 1, Math.floor(playProgress * (points.length - 1)));
      lastPt = drawTrace(points, idx, {
        cx, cy, rad, dpr, shrink, alpha: hidePlotHead ? 0.25 : 1, drawHead: !hidePlotHead,
      });
    }

    updateAxes(lastPt.lat, lastPt.lon, axisFade);
    drawBridgeEmber(handoff, scrollY);
    drawCounts.fire++;
  };

  const computeScrollHandoff = scrollY => {
    if (disableMotion) return 0;
    const appBottom = appBottomDoc - scrollY;
    const mapTop = mapTopDoc - scrollY;
    const isNarrow = vwCached <= 960;
    const triggerFrac = isNarrow ? 0.66 : 0.98;
    if (appBottom > vhCached * triggerFrac) return 0;
    const span = isNarrow ? Math.max(180, vhCached * 0.56) : Math.max(220, vhCached * 0.72);
    const dist = (vhCached * triggerFrac - appBottom) / span;
    const mapBoost = mapTop < vhCached * (isNarrow ? 0.24 : 0.35) ? 1 : 0;
    return clamp(Math.max(dist, mapBoost), 0, 1);
  };

  const syncHandoff = scrollY => {
    if (!inView && handoff === 0 && (appBottomDoc - scrollY) > vhCached * 1.1) return false;
    const next = computeScrollHandoff(scrollY);
    const wasShrunk = handoff > 0.05;
    if (Math.abs(next - handoff) > 0.002) {
      handoff = next;
      drawCanvas(scrollY);
      // If user scrolled back UP from bridge while trace wasn't finished, resume playback seamlessly!
      if (wasShrunk && handoff < 0.35 && inView && !hasPlayed && !taking) {
        playStart = performance.now() - playProgress * PLAY_SECONDS * 1000;
        wake();
      }
    } else if (next >= 0.999 && lastBridgeDisplay) {
      handoff = 1;
      if (prevBridgeBox && bridgeCtx) {
        bridgeCtx.clearRect(prevBridgeBox.x, prevBridgeBox.y, prevBridgeBox.w, prevBridgeBox.h);
        prevBridgeBox = null;
      }
      if (bridge) bridge.style.display = 'none';
      lastBridgeDisplay = false;
      window.__FLY_MAP__?.setHandoffEmberAlpha(1);
      window.__FLY_MAP__?.triggerFlight?.();
    } else if (next <= 0.001 && handoff !== 0) {
      handoff = 0;
      if (prevBridgeBox && bridgeCtx) {
        bridgeCtx.clearRect(prevBridgeBox.x, prevBridgeBox.y, prevBridgeBox.w, prevBridgeBox.h);
        prevBridgeBox = null;
      }
      if (bridge) bridge.style.display = 'none';
      lastBridgeDisplay = false;
      window.__FLY_MAP__?.setHandoffEmberAlpha(1);
      drawCanvas(scrollY);
      if (inView && !hasPlayed && !taking) {
        playStart = performance.now() - playProgress * PLAY_SECONDS * 1000;
        wake();
      }
    }
    return false;
  };

  // --- Section 4b: real gravity sensor + pointer/key fallback ---
  const rotateToScreen = (ax, ay, angle) => {
    const a = ((Number(angle) || 0) % 360 + 360) % 360;
    if (a === 90) return { sx: -ay, sy: ax };
    if (a === 180) return { sx: -ax, sy: -ay };
    if (a === 270) return { sx: ay, sy: -ax };
    return { sx: ax, sy: ay };
  };

  const getScreenAngle = () => (screen.orientation && typeof screen.orientation.angle === 'number'
    ? screen.orientation.angle
    : (typeof window.orientation === 'number' ? window.orientation : 0));

  const appendUserPoint = (x, y) => {
    const cx = clamp(x, -0.96, 0.96);
    const cy = clamp(y, -0.96, 0.96);
    const last = userTrace[userTrace.length - 1];
    if (!last || Math.hypot(cx - last[0], cy - last[1]) > 0.006) {
      userTrace.push([cx, cy]);
      if (userTrace.length > 900) userTrace.shift();
    }
  };

  const processMotionSample = (ax, ay, az, angle, dtSec) => {
    if (typeof ax !== 'number' || typeof ay !== 'number' || !Number.isFinite(ax) || !Number.isFinite(ay)) {
      return false;
    }
    const z = typeof az === 'number' && Number.isFinite(az) ? az : 0;
    const { sx, sy } = rotateToScreen(ax, ay, angle);
    const now = performance.now();

    if (!baseline) {
      if (!calibStart) calibStart = now;
      calibSamples.push({ sx, sy, sz: z });
      if (now - calibStart >= 500 || calibSamples.length >= 25) {
        const n = calibSamples.length;
        const bsx = calibSamples.reduce((s, v) => s + v.sx, 0) / n;
        const bsy = calibSamples.reduce((s, v) => s + v.sy, 0) / n;
        const bsz = calibSamples.reduce((s, v) => s + v.sz, 0) / n;
        const sign = (Math.abs(bsz) >= Math.abs(bsy) ? bsz : bsy) >= 0 ? -1 : 1;
        baseline = { sx: bsx, sy: bsy, sz: bsz, sign };
        takeMode = 'sensor';
        takeDrawStart = now;
        setPrompt('Tilt your phone.');
      }
      return true;
    }

    const rawLat = baseline.sign * (sx - baseline.sx) / GRAVITY;
    const rawLon = baseline.sign * (sy - baseline.sy) / GRAVITY;
    const dt = clamp(dtSec || 0.05, 0.005, 0.25);
    const alpha = 1 - Math.exp(-dt / 0.15);
    const tLat = Math.abs(rawLat) < DEADZONE ? 0 : rawLat;
    const tLon = Math.abs(rawLon) < DEADZONE ? 0 : rawLon;
    smoothX += (tLat - smoothX) * alpha;
    smoothY += (tLon - smoothY) * alpha;
    appendUserPoint(smoothX, smoothY);

    if (!takeFinished && takeDrawStart && (now - takeDrawStart) / 1000 >= TAKE_SECONDS) {
      takeFinished = true;
      setPrompt("That one's yours. In the app, your own riding draws it.");
    }
    return true;
  };

  const onDeviceMotion = e => {
    if (!taking || !inView) return;
    const g = e.accelerationIncludingGravity;
    if (!g || (g.x == null && g.y == null)) return;
    clearTimeout(sensorFallbackTimer);
    const now = performance.now();
    const dt = lastMotionAt ? (now - lastMotionAt) / 1000 : 0.05;
    lastMotionAt = now;
    processMotionSample(g.x, g.y, g.z, getScreenAngle(), dt);
    wake();
  };

  const enablePointerFallback = () => {
    if (!taking || takeMode === 'sensor' || takeMode === 'pointer') return;
    window.removeEventListener('devicemotion', onDeviceMotion);
    takeMode = 'pointer';
    takeDrawStart = performance.now();
    setPrompt('Move it.');
    wake();
  };

  const stopSensor = () => {
    clearTimeout(sensorFallbackTimer);
    window.removeEventListener('devicemotion', onDeviceMotion);
  };

  const startTake = () => {
    if (disableMotion || dataState !== 'ready') return;
    taking = true;
    takeFinished = false;
    takeMode = 'calibrating';
    userTrace = [];
    calibSamples = [];
    calibStart = 0;
    baseline = null;
    smoothX = 0;
    smoothY = 0;
    lastMotionAt = 0;
    takeDrawStart = 0;
    pointerTarget = null;
    if (takeWrap) takeWrap.hidden = true;
    setPrompt('');

    const beginListening = () => {
      if (typeof DeviceMotionEvent === 'undefined') {
        enablePointerFallback();
        return;
      }
      window.addEventListener('devicemotion', onDeviceMotion);
      clearTimeout(sensorFallbackTimer);
      sensorFallbackTimer = setTimeout(() => {
        if (takeMode === 'calibrating') enablePointerFallback();
      }, 1000);
    };

    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      try {
        DeviceMotionEvent.requestPermission()
          .then(res => (res === 'granted' ? beginListening() : enablePointerFallback()))
          .catch(() => enablePointerFallback());
      } catch {
        enablePointerFallback();
      }
    } else {
      beginListening();
    }
    drawCanvas(window.scrollY);
    wake();
  };

  if (takeBtn) takeBtn.addEventListener('click', startTake);

  const updatePointerTarget = e => {
    if (!taking || takeMode !== 'pointer') return;
    const r = plotEl.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width - 0.5) * 2.1;
    const ny = -((e.clientY - r.top) / r.height - 0.5) * 2.1;
    pointerTarget = { x: clamp(nx, -0.92, 0.92), y: clamp(ny, -0.92, 0.92) };
    wake();
  };
  plotEl.addEventListener('pointermove', updatePointerTarget, { passive: true });
  plotEl.addEventListener('pointerdown', updatePointerTarget, { passive: true });

  window.addEventListener('keydown', e => {
    if (!taking || takeMode !== 'pointer' || !inView) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      keysDown.add(e.key);
      keyVec.x = (keysDown.has('ArrowRight') ? 0.65 : 0) - (keysDown.has('ArrowLeft') ? 0.65 : 0);
      keyVec.y = (keysDown.has('ArrowUp') ? 0.65 : 0) - (keysDown.has('ArrowDown') ? 0.65 : 0);
      pointerTarget = { x: keyVec.x, y: keyVec.y };
      wake();
    }
  });
  window.addEventListener('keyup', e => {
    if (keysDown.delete(e.key)) {
      keyVec.x = (keysDown.has('ArrowRight') ? 0.65 : 0) - (keysDown.has('ArrowLeft') ? 0.65 : 0);
      keyVec.y = (keysDown.has('ArrowUp') ? 0.65 : 0) - (keysDown.has('ArrowDown') ? 0.65 : 0);
      pointerTarget = keysDown.size ? { x: keyVec.x, y: keyVec.y } : null;
    }
  });

  // --- Animation loop (runs only when something is changing) ---
  const tick = now => {
    rafId = 0;
    if (disableMotion || dataState !== 'ready' || !inView || document.hidden) return;

    let keepGoing = false;
    if (!taking && !hasPlayed && handoff < 0.36) {
      if (!playStart) playStart = now - playProgress * PLAY_SECONDS * 1000;
      playProgress = clamp((now - playStart) / (PLAY_SECONDS * 1000), 0, 1);
      if (playProgress >= 0.38 && takeWrap && takeWrap.hidden && !disableMotion) {
        takeWrap.hidden = false;
      }
      if (playProgress >= 1) {
        hasPlayed = true;
      } else {
        keepGoing = true;
      }
    }

    if (taking && takeMode === 'pointer') {
      if (pointerTarget) {
        smoothX += (pointerTarget.x - smoothX) * 0.18;
        smoothY += (pointerTarget.y - smoothY) * 0.18;
      } else {
        smoothX *= 0.94;
        smoothY *= 0.94;
      }
      if (Math.hypot(smoothX, smoothY) > 0.015 || pointerTarget) {
        appendUserPoint(smoothX, smoothY);
        keepGoing = true;
      }
      if (!takeFinished && takeDrawStart && (now - takeDrawStart) / 1000 >= TAKE_SECONDS) {
        takeFinished = true;
        setPrompt("That one's yours. In the app, your own riding draws it.");
      } else if (!takeFinished && userTrace.length > 1) {
        keepGoing = true;
      }
    }

    drawCanvas(window.__SCROLL_HUB__ ? window.__SCROLL_HUB__.getScrollY() : window.scrollY);
    if (keepGoing && inView && !document.hidden) rafId = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (disableMotion || dataState !== 'ready' || document.hidden || !inView) return;
    if (!rafId) rafId = requestAnimationFrame(tick);
  };

  if (window.__SCROLL_HUB__) {
    window.__SCROLL_HUB__.register({
      name: 'fire',
      measure: () => {
        measureHandoff();
        if (dataState === 'ready' && inView) drawCanvas(window.scrollY);
      },
      tick: (_, sy) => syncHandoff(sy),
    });
  } else {
    window.addEventListener('scroll', () => syncHandoff(window.scrollY), { passive: true });
    window.addEventListener('resize', () => {
      measureHandoff();
      drawCanvas(window.scrollY);
      syncHandoff(window.scrollY);
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!document.hidden && inView) {
      if (!hasPlayed && !taking) playStart = performance.now() - playProgress * PLAY_SECONDS * 1000;
      wake();
    }
  });

  if (disableMotion) {
    setFallbackVisible(true);
    if (takeWrap) takeWrap.hidden = true;
    if (bridge) bridge.style.display = 'none';
  }

  if ('IntersectionObserver' in window) {
    const loader = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        loadData();
        loader.disconnect();
      }
    }, { rootMargin: '80% 0px' });
    loader.observe(section);

    const viewObs = new IntersectionObserver(entries => {
      const nowIn = entries.some(e => e.isIntersecting);
      inView = nowIn;
      if (nowIn) {
        loadData();
        if (dataState === 'ready' && !disableMotion) {
          if (!hasPlayed && !taking) playStart = performance.now() - playProgress * PLAY_SECONDS * 1000;
          wake();
        }
      } else {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (taking) stopSensor();
      }
    }, { threshold: 0.05 });
    viewObs.observe(section);
  } else {
    loadData();
    inView = true;
  }

  // Synchronous visibility check so direct #tech / #app anchor jumps activate immediately
  const initR = section.getBoundingClientRect();
  if (initR.bottom > 0 && initR.top < window.innerHeight * 1.4) {
    inView = initR.bottom > 0 && initR.top < window.innerHeight;
    loadData();
  }

  // Test & review hooks
  window.__FIRE_SCENE__ = {
    getState: () => ({
      dataState, playProgress, hasPlayed, handoff, emberStyle,
      taking, takeMode, smoothX, smoothY,
      userCount: userTrace.length,
      disableMotion,
      fallbackVisible: fallbackImg ? getComputedStyle(fallbackImg).opacity !== '0' : true,
      takeVisible: takeWrap ? !takeWrap.hidden : false,
      prompt: promptEl ? promptEl.textContent : '',
      baseline,
    }),
    setProgress: p => {
      loadData();
      playProgress = clamp(Number(p) || 0, 0, 1);
      playStart = performance.now() - playProgress * PLAY_SECONDS * 1000;
      hasPlayed = playProgress >= 1;
      if (hasPlayed && takeWrap && !disableMotion) takeWrap.hidden = false;
      drawCanvas(window.scrollY);
    },
    setHandoff: h => {
      handoff = clamp(Number(h) || 0, 0, 1);
      drawCanvas(window.scrollY);
    },
    setEmberStyle: s => {
      emberStyle = s === 'a' ? 'a' : 'b';
      drawCanvas(window.scrollY);
    },
    startTake,
    feedMotion: (ax, ay, az, angle = 0, dt = 0.05) => {
      if (!taking) startTake();
      clearTimeout(sensorFallbackTimer);
      processMotionSample(ax, ay, az, angle, dt);
      drawCanvas(window.scrollY);
    },
    forceFallback: enablePointerFallback,
  };
})();
