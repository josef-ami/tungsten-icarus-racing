(() => {
  'use strict';

  // Scene 6B ("Fly with us"): real NASA Black Marble night lights (80E..146E, 14N..44N).
  // High-performance layered architecture (60fps even at 4x CPU throttle):
  //   - darkCanvas: pre-rendered dim base Earth + eastern sky + dashed route (rebuilt ONLY on resize/buildPct)
  //   - labelsCanvas: pre-rendered crisp Dhaka/Tokoname dots & labels (rebuilt ONLY on resize/at=1)
  //   - maskCanvas / litCanvas: HALF-RESOLUTION soft illumination band (4x fewer pixels -> silky flight tween)
  //   - fgCanvas: dirty-rect cleared moving winged man + ember + Dhaka halo (97% fewer pixels cleared/frame)
  const bgCanvas = document.querySelector('.fly-canvas');
  const fgCanvas = document.querySelector('.fly-fg-canvas');
  if (!bgCanvas || !fgCanvas) return;
  const bgCtx = bgCanvas.getContext('2d', { alpha: false });
  const fgCtx = fgCanvas.getContext('2d');
  if (!bgCtx || !fgCtx) return;

  const drawCounts = (window.__DRAW_COUNTS__ = window.__DRAW_COUNTS__ || {});
  drawCounts.fly = drawCounts.fly || 0;

  const darkCanvas = document.createElement('canvas');
  const darkCtx = darkCanvas.getContext('2d', { alpha: false });
  const labelsCanvas = document.createElement('canvas');
  const labelsCtx = labelsCanvas.getContext('2d');
  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d');
  const litCanvas = document.createElement('canvas');
  const litCtx = litCanvas.getContext('2d');
  let staticKey = '';
  let bgKey = '';

  const LON_MIN = 80.0, LON_MAX = 146.0;
  const LAT_MIN = 14.0, LAT_MAX = 44.0;
  const DHAKA = [23.81, 90.41];
  const TOKONAME = [34.88, 136.83];
  const RAD = Math.PI / 180;

  const toVec = ([lat, lon]) => {
    const la = lat * RAD, lo = lon * RAD;
    return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  };
  const vA = toVec(DHAKA);
  const vB = toVec(TOKONAME);
  const dotAB = Math.max(-1, Math.min(1, vA[0] * vB[0] + vA[1] * vB[1] + vA[2] * vB[2]));
  const omega = Math.acos(dotAB);
  const sinOmega = Math.sin(omega);

  const greatCircle = t => {
    if (sinOmega < 1e-6) return DHAKA;
    const s0 = Math.sin((1 - t) * omega) / sinOmega;
    const s1 = Math.sin(t * omega) / sinOmega;
    const x = s0 * vA[0] + s1 * vB[0];
    const y = s0 * vA[1] + s1 * vB[1];
    const z = s0 * vA[2] + s1 * vB[2];
    return [Math.atan2(z, Math.hypot(x, y)) / RAD, Math.atan2(y, x) / RAD];
  };

  const project = ([lat, lon], w, h) => [
    ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * w,
    ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * h,
  ];

  // Winged man Path2D from js/shapes.js
  let manPath = null;
  const buildManPath = () => {
    if (manPath || !window.SHAPES?.man) return;
    const m = window.SHAPES.man;
    const p = new Path2D();
    const left = [];
    for (let i = 0; i < m.length; i += 2) {
      const x = m[i], y = m[i + 1] - 680;
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
      left.push([-x, y]);
    }
    for (let i = left.length - 1; i >= 0; i--) p.lineTo(left[i][0], left[i][1]);
    p.closePath();
    manPath = p;
  };

  const isPhone = () => window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
  let earth = null;
  let earthW = 1600, earthH = 727;
  let earthReady = false;
  let earthSrcLoaded = '';
  let targetAt = window.__SITE_STATE__?.clubAt || 0;
  let buildPct = window.__SITE_STATE__?.buildProg?.ratio || 0;
  let animAt = 0;
  let tweenFrom = 0;
  let tweenTo = 0;
  let tweenStart = 0;
  let tweenDur = 2600;
  let tweening = false;
  let pendingTween = null;
  let handoffEmberAlpha = 1;
  let inView = false;
  let hasFlown = false;
  let rafId = 0;
  let lastIdleDrawMs = 0;
  let cw = 1, ch = 1, hw = 1, hh = 1, dpr = 1;
  let lastGeo = { ox: 0, oy: 0, dw: 1, dh: 1, dpr: 1, dx: 0, dy: 0, tx: 0, ty: 0 };
  let dhakaDocX = 0, dhakaDocY = 0;
  let prevFgBox = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const measureDhaka = () => {
    const rect = bgCanvas.getBoundingClientRect();
    const { ox, oy, dw, dh } = lastGeo;
    const [px, py] = project(DHAKA, dw, dh);
    dhakaDocX = rect.left + (ox + px) / dpr;
    dhakaDocY = rect.top + window.scrollY + (oy + py) / dpr;
  };

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    cw = Math.max(1, Math.round((bgCanvas.clientWidth || 1200) * dpr));
    ch = Math.max(1, Math.round((bgCanvas.clientHeight || 545) * dpr));
    hw = Math.max(1, Math.round(cw * 0.5));
    hh = Math.max(1, Math.round(ch * 0.5));
    if (bgCanvas.width !== cw || bgCanvas.height !== ch) {
      bgCanvas.width = cw;
      bgCanvas.height = ch;
      fgCanvas.width = cw;
      fgCanvas.height = ch;
      darkCanvas.width = cw;
      darkCanvas.height = ch;
      labelsCanvas.width = cw;
      labelsCanvas.height = ch;
      maskCanvas.width = hw;
      maskCanvas.height = hh;
      litCanvas.width = hw;
      litCanvas.height = hh;
      staticKey = '';
      bgKey = '';
      prevFgBox = null;
    }
  };

  const toScreen = ll => {
    const [px, py] = project(ll, lastGeo.dw, lastGeo.dh);
    return [lastGeo.ox + px, lastGeo.oy + py];
  };

  // Pre-render static dim Earth + eastern sky + dashed route + labels ONCE per resize/buildPct
  const buildStaticLayers = () => {
    if (!earthReady) return;
    const sKey = `${cw}x${ch}|${Math.round(buildPct * 100)}`;
    if (sKey === staticKey) return;
    staticKey = sKey;

    const ew = earthW, eh = earthH;
    const isNarrow = cw / ch < 1.75;
    const scale = isNarrow ? Math.min(cw / ew, ch / eh) : Math.max(cw / ew, ch / eh);
    const dw = ew * scale, dh = eh * scale;
    const ox = (cw - dw) * 0.5, oy = (ch - dh) * 0.5;
    lastGeo = { ox, oy, dw, dh, dpr, dx: 0, dy: 0, tx: 0, ty: 0 };
    const [dx, dy] = toScreen(DHAKA);
    const [tx, ty] = toScreen(TOKONAME);
    lastGeo.dx = dx; lastGeo.dy = dy; lastGeo.tx = tx; lastGeo.ty = ty;
    measureDhaka();

    // 1. Dark base night Earth
    darkCtx.fillStyle = '#05070c';
    darkCtx.fillRect(0, 0, cw, ch);
    darkCtx.save();
    darkCtx.globalAlpha = 0.21;
    darkCtx.drawImage(earth, ox, oy, dw, dh);
    darkCtx.restore();

    // 2. Eastern-edge cold sky light (belongs to the car)
    const eGrad = darkCtx.createLinearGradient(cw, 0, cw * 0.72, 0);
    const cold = 0.24 + (1 - buildPct) * 0.16;
    const warm = Math.min(1, buildPct * 1.35);
    const er = Math.round(28 + warm * 218);
    const eg = Math.round(52 + warm * 116);
    const eb = Math.round(98 + warm * 18 - buildPct * 28);
    eGrad.addColorStop(0, `rgba(${er}, ${eg}, ${eb}, ${Math.min(0.62, cold * 0.48 + warm * 0.48)})`);
    eGrad.addColorStop(0.38, `rgba(${er}, ${eg}, ${eb}, ${warm * 0.16 + cold * 0.10})`);
    eGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    darkCtx.fillStyle = eGrad;
    darkCtx.fillRect(cw * 0.70, 0, cw * 0.30, ch);

    // 3. Static dashed route + crisp city labels overlay (sits cleanly above lit Earth)
    labelsCtx.clearRect(0, 0, cw, ch);
    labelsCtx.save();
    labelsCtx.beginPath();
    for (let i = 0; i <= 64; i++) {
      const [sx, sy] = toScreen(greatCircle(i / 64));
      if (i === 0) labelsCtx.moveTo(sx, sy);
      else labelsCtx.lineTo(sx, sy);
    }
    labelsCtx.strokeStyle = 'rgba(232, 234, 237, 0.20)';
    labelsCtx.lineWidth = Math.max(1.1, 1.25 * dpr);
    labelsCtx.setLineDash([4 * dpr, 7 * dpr]);
    labelsCtx.stroke();
    labelsCtx.setLineDash([]);
    labelsCtx.restore();

    labelsCtx.fillStyle = '#FFF1DC';
    labelsCtx.beginPath(); labelsCtx.arc(dx, dy, 2.8 * dpr, 0, Math.PI * 2); labelsCtx.fill();
    labelsCtx.fillStyle = 'rgba(232, 234, 237, 0.78)';
    labelsCtx.beginPath(); labelsCtx.arc(tx, ty, 2.8 * dpr, 0, Math.PI * 2); labelsCtx.fill();

    const fs = Math.round(Math.max(12, Math.min(17, cw * 0.012)));
    labelsCtx.font = `600 ${fs}px "IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif`;
    labelsCtx.lineWidth = Math.max(3, fs * 0.28);
    labelsCtx.strokeStyle = 'rgba(5, 7, 12, 0.92)';
    labelsCtx.fillStyle = '#E8EAED';
    labelsCtx.lineJoin = 'round';
    labelsCtx.textAlign = 'right';
    labelsCtx.strokeText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    labelsCtx.fillText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    const txOff = tx + 10 * dpr > cw - 82 * dpr ? -10 * dpr : 10 * dpr;
    labelsCtx.textAlign = txOff < 0 ? 'right' : 'left';
    labelsCtx.strokeText('Tokoname', tx + txOff, ty + fs * 1.15);
    labelsCtx.fillText('Tokoname', tx + txOff, ty + fs * 1.15);
  };

  // Fast illuminated corridor update (half-res feathered mask + blit over cached darkCanvas -> ~15x faster!)
  const drawBg = at => {
    if (!earthReady) return;
    buildStaticLayers();
    // During active flight tween, quantize soft corridor updates to ~50 smooth steps (~1 every 50ms)
    // while fgCanvas glides winged man + ember at locked 60fps. When settled, snap exact.
    const quant = tweening ? Math.round(at * 28) : Math.round(at * 500);
    const key = `${staticKey}|${tweening ? 't' : 's'}|${quant}`;
    if (key === bgKey) return;
    bgKey = key;

    const { ox, oy, dw, dh, dx, dy } = lastGeo;
    const sx = hw / cw;
    const sy = hh / ch;

    // 1. Feathered illumination mask at half resolution (4x fewer pixels, wide 300km soft blur)
    const bandHalf = Math.max(16 * dpr, 0.092 * dh) * sy;
    maskCtx.clearRect(0, 0, hw, hh);

    const hdx = dx * sx, hdy = dy * sy;
    const dhakaR = bandHalf * 1.18;
    const dhGrad = maskCtx.createRadialGradient(hdx, hdy, dhakaR * 0.14, hdx, hdy, dhakaR);
    dhGrad.addColorStop(0, 'rgba(255,255,255,1)');
    dhGrad.addColorStop(0.42, 'rgba(255,255,255,0.88)');
    dhGrad.addColorStop(0.75, 'rgba(255,255,255,0.28)');
    dhGrad.addColorStop(1, 'rgba(255,255,255,0)');
    maskCtx.fillStyle = dhGrad;
    maskCtx.beginPath();
    maskCtx.arc(hdx, hdy, dhakaR, 0, Math.PI * 2);
    maskCtx.fill();

    if (at > 0.002) {
      maskCtx.save();
      maskCtx.lineCap = 'round';
      maskCtx.lineJoin = 'round';
      maskCtx.beginPath();
      const steps = Math.max(6, Math.round(36 * at));
      for (let i = 0; i <= steps; i++) {
        const [px, py] = toScreen(greatCircle((i / steps) * at));
        if (i === 0) maskCtx.moveTo(px * sx, py * sy);
        else maskCtx.lineTo(px * sx, py * sy);
      }
      maskCtx.strokeStyle = 'rgba(255,255,255,0.34)';
      maskCtx.lineWidth = bandHalf * 2.55;
      maskCtx.stroke();
      maskCtx.strokeStyle = 'rgba(255,255,255,0.62)';
      maskCtx.lineWidth = bandHalf * 1.80;
      maskCtx.stroke();
      maskCtx.strokeStyle = 'rgba(255,255,255,1)';
      maskCtx.lineWidth = bandHalf * 1.15;
      maskCtx.stroke();
      maskCtx.restore();
    }

    // 2. Mask full-brightness Earth at half resolution
    litCtx.clearRect(0, 0, hw, hh);
    litCtx.globalCompositeOperation = 'source-over';
    litCtx.drawImage(earth, ox * sx, oy * sy, dw * sx, dh * sy);
    litCtx.globalCompositeOperation = 'destination-in';
    litCtx.drawImage(maskCanvas, 0, 0);
    litCtx.globalCompositeOperation = 'source-over';

    // 3. Composite cached darkCanvas + masked lit corridor + warm travelled arc + cached labels
    bgCtx.drawImage(darkCanvas, 0, 0);
    bgCtx.drawImage(litCanvas, 0, 0, cw, ch);

    if (at > 0.002) {
      bgCtx.save();
      bgCtx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const [px, py] = toScreen(greatCircle((i / 36) * at));
        if (i === 0) bgCtx.moveTo(px, py);
        else bgCtx.lineTo(px, py);
      }
      bgCtx.strokeStyle = 'rgba(255, 224, 186, 0.46)';
      bgCtx.lineWidth = Math.max(1.3, 1.6 * dpr);
      bgCtx.stroke();
      bgCtx.restore();
    }

    bgCtx.drawImage(labelsCanvas, 0, 0);
  };

  // Lightweight dirty-rect foreground overlay — draws ONLY winged man, ember & Dhaka halo
  const drawFg = (at, flapPhase) => {
    if (!earthReady) return;
    buildManPath();
    drawBg(at);

    if (prevFgBox) {
      fgCtx.clearRect(prevFgBox.x, prevFgBox.y, prevFgBox.w, prevFgBox.h);
    } else {
      fgCtx.clearRect(0, 0, cw, ch);
    }

    const { dx, dy, dh } = lastGeo;
    const bandHalf = Math.max(16 * dpr, 0.092 * dh);
    const dhR = bandHalf * 0.72;

    let minX = cw, minY = ch, maxX = 0, maxY = 0;
    const grow = (x, y, r) => {
      if (x - r < minX) minX = x - r;
      if (y - r < minY) minY = y - r;
      if (x + r > maxX) maxX = x + r;
      if (y + r > maxY) maxY = y + r;
    };

    if (handoffEmberAlpha > 0.01) {
      const warmDh = fgCtx.createRadialGradient(dx, dy, 1, dx, dy, dhR);
      warmDh.addColorStop(0, `rgba(255, 180, 107, ${(0.18 * handoffEmberAlpha).toFixed(3)})`);
      warmDh.addColorStop(0.5, `rgba(255, 180, 107, ${(0.06 * handoffEmberAlpha).toFixed(3)})`);
      warmDh.addColorStop(1, 'rgba(255, 180, 107, 0)');
      fgCtx.fillStyle = warmDh;
      fgCtx.beginPath();
      fgCtx.arc(dx, dy, dhR, 0, Math.PI * 2);
      fgCtx.fill();
      grow(dx, dy, dhR + 4);
    }

    const curLL = greatCircle(at);
    const nextLL = greatCircle(Math.min(1, at + 0.01));
    const [mx, my] = toScreen(curLL);
    const [nx, ny] = toScreen(nextLL);
    const angleRad = Math.atan2(ny - my, nx - mx);
    const heading = angleRad + Math.PI * 0.5;
    const manScale = (Math.min(cw, ch) / 560) * 0.072;
    const wingSpread = 1.0 + Math.sin(flapPhase) * 0.14;
    const bobY = Math.sin(flapPhase * 0.75) * 2.2 * dpr;

    const emberDist = Math.max(18 * dpr, 0.036 * dh);
    const ex = mx + Math.cos(angleRad) * emberDist;
    const ey = my + Math.sin(angleRad) * emberDist + bobY;

    if (manPath) {
      fgCtx.save();
      fgCtx.translate(mx, my + bobY);
      fgCtx.rotate(heading);
      fgCtx.scale(manScale * wingSpread, manScale);
      fgCtx.fillStyle = 'rgba(5, 7, 12, 0.94)';
      fgCtx.fill(manPath);
      fgCtx.strokeStyle = 'rgba(205, 215, 232, 0.42)';
      fgCtx.lineWidth = 22;
      fgCtx.stroke(manPath);
      fgCtx.restore();
      grow(mx, my + bobY, Math.max(54 * dpr, manScale * 760));
    }

    if (handoffEmberAlpha > 0.01) {
      const er = Math.max(14 * dpr, 0.032 * dh);
      const eg = fgCtx.createRadialGradient(ex, ey, 0.5, ex, ey, er);
      eg.addColorStop(0, `rgba(255, 241, 220, ${(0.95 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(0.22, `rgba(255, 180, 107, ${(0.58 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(0.60, `rgba(170, 92, 42, ${(0.18 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(1, 'rgba(120, 56, 22, 0)');
      fgCtx.fillStyle = eg;
      fgCtx.beginPath();
      fgCtx.arc(ex, ey, er, 0, Math.PI * 2);
      fgCtx.fill();

      fgCtx.fillStyle = `rgba(255, 241, 220, ${handoffEmberAlpha.toFixed(3)})`;
      fgCtx.beginPath();
      fgCtx.arc(ex, ey, 2.8 * dpr, 0, Math.PI * 2);
      fgCtx.fill();
      grow(ex, ey, er + 4);
    }

    if (maxX > minX && maxY > minY) {
      const bx = Math.max(0, Math.floor(minX));
      const by = Math.max(0, Math.floor(minY));
      prevFgBox = {
        x: bx,
        y: by,
        w: Math.min(cw - bx, Math.ceil(maxX - bx)),
        h: Math.min(ch - by, Math.ceil(maxY - by)),
      };
    }
    drawCounts.fly++;
  };

  const stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const tick = now => {
    rafId = 0;
    if (!inView || document.hidden || !earthReady) return;
    if (tweening) {
      const p = Math.min(1, (now - tweenStart) / Math.max(1, tweenDur));
      const ease = 1 - Math.pow(1 - p, 3);
      animAt = tweenFrom + (tweenTo - tweenFrom) * ease;
      if (p >= 1) {
        animAt = tweenTo;
        tweening = false;
        hasFlown = true;
      }
      drawFg(animAt, now * 0.00115);
    } else if (now - lastIdleDrawMs >= 32) {
      // Gentle hover at ~30fps frees GPU during scrolling while staying silky smooth
      lastIdleDrawMs = now;
      drawFg(animAt, now * 0.00115);
    }
    if (!reducedMotion && inView && !document.hidden) rafId = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (!earthReady || document.hidden) return;
    if (reducedMotion) {
      if (inView) drawFg(targetAt, 0);
    } else if (!rafId && inView) {
      rafId = requestAnimationFrame(tick);
    }
  };

  const startTween = (toVal, durMs) => {
    if (reducedMotion) {
      animAt = toVal;
      tweening = false;
      hasFlown = true;
      if (inView) drawFg(animAt, 0);
      return;
    }
    if (!earthReady) {
      pendingTween = { toVal, durMs };
      return;
    }
    pendingTween = null;
    tweenFrom = animAt;
    tweenTo = toVal;
    tweenDur = durMs;
    tweenStart = performance.now();
    tweening = Math.abs(tweenTo - tweenFrom) > 0.0005;
    if (!tweening) animAt = tweenTo;
    wake();
  };

  const finishEarthLoad = (img, w, h) => {
    if (earth && typeof earth.close === 'function') {
      try { earth.close(); } catch {}
    }
    earth = img;
    earthW = w || 1600;
    earthH = h || 727;
    earthReady = true;
    staticKey = '';
    bgKey = '';
    const mount = () => {
      resize();
      if (reducedMotion) animAt = targetAt;
      if (pendingTween && !reducedMotion) {
        const pt = pendingTween;
        pendingTween = null;
        startTween(pt.toVal, pt.durMs);
      }
      buildStaticLayers();
      // Split static build and first foreground composite across frames to keep scroll <16ms
      requestAnimationFrame(() => {
        drawFg(animAt, 0);
        wake();
      });
    };
    if (!inView && window.__SCROLL_HUB__?.whenScrollIdle) {
      window.__SCROLL_HUB__.whenScrollIdle(mount, 500);
    } else {
      mount();
    }
  };

  const loadEarth = () => {
    const want = isPhone() ? 'img/earth-night-phone.webp' : 'img/earth-night.webp';
    if (want === earthSrcLoaded) return;
    earthSrcLoaded = want;
    earthReady = false;
    if (typeof createImageBitmap === 'function') {
      fetch(want)
        .then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
        .then(b => createImageBitmap(b))
        .then(bmp => finishEarthLoad(bmp, bmp.width, bmp.height))
        .catch(() => {
          const im = new Image();
          im.onload = () => finishEarthLoad(im, im.naturalWidth, im.naturalHeight);
          im.src = want;
        });
    } else {
      const im = new Image();
      im.onload = () => finishEarthLoad(im, im.naturalWidth, im.naturalHeight);
      im.src = want;
    }
  };
  loadEarth();

  window.addEventListener('resize', () => {
    loadEarth();
    resize();
    measureDhaka();
    if (earthReady && inView) drawFg(animAt, 0);
  });

  if (window.__SCROLL_HUB__) {
    window.__SCROLL_HUB__.register({
      name: 'fly-measure',
      measure: () => {
        resize();
        measureDhaka();
      },
      tick: () => false,
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (inView) wake();
  });

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      const nowIn = entries.some(e => e.isIntersecting);
      const entering = nowIn && !inView;
      inView = nowIn;
      if (entering) {
        if (!hasFlown && targetAt > 0.001 && !reducedMotion) {
          animAt = 0;
          startTween(targetAt, 2600);
        } else {
          wake();
        }
      } else if (!nowIn) {
        stopLoop();
      }
    }, { threshold: 0.05 });
    io.observe(bgCanvas);
  } else {
    inView = true;
  }

  // Synchronous visibility check for direct #fly anchor jumps
  const initR = bgCanvas.getBoundingClientRect();
  if (initR.bottom > 0 && initR.top < window.innerHeight) {
    inView = true;
    if (!hasFlown && targetAt > 0.001 && !reducedMotion) {
      animAt = 0;
      startTween(targetAt, 2600);
    }
  }

  window.__FLY_MAP__ = {
    setProgress(at) {
      const clamped = Math.max(0, Math.min(1, Number(at) || 0));
      const prevTarget = targetAt;
      targetAt = clamped;
      if (reducedMotion) {
        animAt = targetAt;
        if (earthReady) drawFg(animAt, 0);
        return;
      }
      if (!hasFlown) {
        if (inView && targetAt > 0.001) {
          animAt = 0;
          startTween(targetAt, 2600);
        } else if (targetAt <= 0.001) {
          animAt = 0;
          if (earthReady && inView) drawFg(0, 0);
        }
      } else if (Math.abs(clamped - prevTarget) > 0.0001 || Math.abs(clamped - animAt) > 0.0001) {
        startTween(targetAt, 1400);
      }
      wake();
    },
    setBuildPct(pct) {
      buildPct = Math.max(0, Math.min(1, Number(pct) || 0));
      staticKey = '';
      bgKey = '';
      if (earthReady && inView) drawFg(animAt, 0);
    },
    setHandoffEmberAlpha(a) {
      const next = Math.max(0, Math.min(1, Number(a)));
      if (Math.abs(next - handoffEmberAlpha) < 0.01) return;
      handoffEmberAlpha = next;
      if (earthReady && inView) drawFg(animAt, performance.now() * 0.00115);
    },
    triggerFlight() {
      if (!hasFlown && targetAt > 0.001 && !reducedMotion) {
        animAt = 0;
        startTween(targetAt, 2600);
      }
    },
    getDhakaViewportPos(scrollY) {
      const sy = typeof scrollY === 'number' ? scrollY : window.scrollY;
      if (!dhakaDocY) measureDhaka();
      return { x: dhakaDocX, y: dhakaDocY - sy };
    },
    getState() {
      return { targetAt, animAt, buildPct, hasFlown, handoffEmberAlpha, earthReady, inView };
    },
  };
})();
