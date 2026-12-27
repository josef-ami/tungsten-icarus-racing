(() => {
  'use strict';

  // Scene 6B ("Fly with us"): real NASA Black Marble night lights (80E..146E, 14N..44N).
  // The land sits dark (~7% physical brightness so coastlines remain legible).
  // The winged man (window.SHAPES.man) carries the ember eastward from Dhaka to Tokoname.
  // Where he has passed, city lights come on in a ~300 km band to each side with soft edges.
  const canvas = document.querySelector('.fly-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d');
  const litCanvas = document.createElement('canvas');
  const litCtx = litCanvas.getContext('2d');
  const bgCanvas = document.createElement('canvas');
  const bgCtx = bgCanvas.getContext('2d');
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
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD;
    const lon = Math.atan2(y, x) / RAD;
    return [lat, lon];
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

  const earth = new Image();
  let earthReady = false;
  let targetAt = 0; // 0..1 along route
  let buildPct = 0; // 0..1 matching Scene 4 sky
  let animAt = 0;
  let tweenFrom = 0;
  let tweenTo = 0;
  let tweenStart = 0;
  let tweenDur = 2600;
  let tweening = false;
  let handoffEmberAlpha = 1;
  let inView = false;
  let hasFlown = false;
  let rafId = 0;
  let lastGeo = { ox: 0, oy: 0, dw: 1, dh: 1, dpr: 1 };
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const drawEasternDawn = (w, h, pct) => {
    // Cold broad sky glow on the eastern edge (belongs to the car, distinct from warm city lights)
    const grad = ctx.createLinearGradient(w, 0, w * 0.72, 0);
    const cold = 0.24 + (1 - pct) * 0.16;
    const warm = Math.min(1, pct * 1.35);
    const r = Math.round(28 + warm * 218);
    const g = Math.round(52 + warm * 116);
    const b = Math.round(98 + warm * 18 - pct * 28);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${Math.min(0.62, cold * 0.48 + warm * 0.48)})`);
    grad.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, ${warm * 0.16 + cold * 0.10})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(w * 0.70, 0, w * 0.30, h);
  };

  const draw = (at, flapPhase) => {
    if (!earthReady) return;
    buildManPath();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round((canvas.clientWidth || 1200) * dpr));
    const ch = Math.max(1, Math.round((canvas.clientHeight || 545) * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    if (maskCanvas.width !== cw || maskCanvas.height !== ch) {
      maskCanvas.width = cw;
      maskCanvas.height = ch;
      litCanvas.width = cw;
      litCanvas.height = ch;
    }

    const ew = earth.naturalWidth, eh = earth.naturalHeight;
    const isNarrow = cw / ch < 1.75;
    const scale = isNarrow ? Math.min(cw / ew, ch / eh) : Math.max(cw / ew, ch / eh);
    const dw = ew * scale, dh = eh * scale;
    const ox = (cw - dw) * 0.5, oy = (ch - dh) * 0.5;
    lastGeo = { ox, oy, dw, dh, dpr };

    const toScreen = ll => {
      const [px, py] = project(ll, dw, dh);
      return [ox + px, oy + py];
    };

    const [dx, dy] = toScreen(DHAKA);
    const [tx, ty] = toScreen(TOKONAME);
    const nextBgKey = `${cw}x${ch}|${Math.round(at * 500)}|${Math.round(buildPct * 100)}`;

    // Cache heavy Earth + illumination mask + dawn composite so hover/handoff frames only blit bgCanvas
    if (nextBgKey !== bgKey) {
      bgKey = nextBgKey;
      if (bgCanvas.width !== cw || bgCanvas.height !== ch) {
        bgCanvas.width = cw;
        bgCanvas.height = ch;
        maskCanvas.width = cw;
        maskCanvas.height = ch;
        litCanvas.width = cw;
        litCanvas.height = ch;
      }

      // 1. Dark base night Earth (~7% physical brightness; dim enough to feel unlit, clear coastlines outdoors)
      bgCtx.fillStyle = '#05070c';
      bgCtx.fillRect(0, 0, cw, ch);
      bgCtx.save();
      bgCtx.globalAlpha = 0.21;
      bgCtx.drawImage(earth, ox, oy, dw, dh);
      bgCtx.restore();

      // 2. Build feathered illumination mask where he has passed (~300 km each side)
      const bandHalf = Math.max(16 * dpr, 0.092 * dh);
      maskCtx.clearRect(0, 0, cw, ch);

      const dhakaR = bandHalf * 1.18;
      const dhGrad = maskCtx.createRadialGradient(dx, dy, dhakaR * 0.14, dx, dy, dhakaR);
      dhGrad.addColorStop(0, 'rgba(255,255,255,1)');
      dhGrad.addColorStop(0.42, 'rgba(255,255,255,0.88)');
      dhGrad.addColorStop(0.75, 'rgba(255,255,255,0.28)');
      dhGrad.addColorStop(1, 'rgba(255,255,255,0)');
      maskCtx.fillStyle = dhGrad;
      maskCtx.beginPath();
      maskCtx.arc(dx, dy, dhakaR, 0, Math.PI * 2);
      maskCtx.fill();

      if (at > 0.002) {
        maskCtx.save();
        maskCtx.lineCap = 'round';
        maskCtx.lineJoin = 'round';
        maskCtx.beginPath();
        const steps = Math.max(8, Math.round(64 * at));
        for (let i = 0; i <= steps; i++) {
          const [sx, sy] = toScreen(greatCircle((i / steps) * at));
          if (i === 0) maskCtx.moveTo(sx, sy);
          else maskCtx.lineTo(sx, sy);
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

      // 3. Composite full-brightness Earth through illumination mask onto litCanvas
      litCtx.clearRect(0, 0, cw, ch);
      litCtx.globalCompositeOperation = 'source-over';
      litCtx.drawImage(earth, ox, oy, dw, dh);
      litCtx.globalCompositeOperation = 'destination-in';
      litCtx.drawImage(maskCanvas, 0, 0);
      litCtx.globalCompositeOperation = 'source-over';
      bgCtx.drawImage(litCanvas, 0, 0);

      // 4. Eastern-edge cold sky light (belongs to the car)
      const eGrad = bgCtx.createLinearGradient(cw, 0, cw * 0.72, 0);
      const cold = 0.24 + (1 - buildPct) * 0.16;
      const warm = Math.min(1, buildPct * 1.35);
      const er = Math.round(28 + warm * 218);
      const eg = Math.round(52 + warm * 116);
      const eb = Math.round(98 + warm * 18 - buildPct * 28);
      eGrad.addColorStop(0, `rgba(${er}, ${eg}, ${eb}, ${Math.min(0.62, cold * 0.48 + warm * 0.48)})`);
      eGrad.addColorStop(0.38, `rgba(${er}, ${eg}, ${eb}, ${warm * 0.16 + cold * 0.10})`);
      eGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      bgCtx.fillStyle = eGrad;
      bgCtx.fillRect(cw * 0.70, 0, cw * 0.30, ch);

      // 5. Route lines
      bgCtx.save();
      bgCtx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const [sx, sy] = toScreen(greatCircle(i / 64));
        if (i === 0) bgCtx.moveTo(sx, sy);
        else bgCtx.lineTo(sx, sy);
      }
      bgCtx.strokeStyle = 'rgba(232, 234, 237, 0.20)';
      bgCtx.lineWidth = Math.max(1.1, 1.25 * dpr);
      bgCtx.setLineDash([4 * dpr, 7 * dpr]);
      bgCtx.stroke();
      bgCtx.setLineDash([]);

      if (at > 0.002) {
        bgCtx.beginPath();
        for (let i = 0; i <= 48; i++) {
          const [sx, sy] = toScreen(greatCircle((i / 48) * at));
          if (i === 0) bgCtx.moveTo(sx, sy);
          else bgCtx.lineTo(sx, sy);
        }
        bgCtx.strokeStyle = 'rgba(255, 224, 186, 0.46)';
        bgCtx.lineWidth = Math.max(1.3, 1.6 * dpr);
        bgCtx.stroke();
      }
      bgCtx.restore();
    }

    ctx.drawImage(bgCanvas, 0, 0);

    // Subtle warm glow around Dhaka modulated by arrival ember alpha
    const bandHalf = Math.max(16 * dpr, 0.092 * dh);
    const warmDh = ctx.createRadialGradient(dx, dy, 1, dx, dy, bandHalf * 0.72);
    warmDh.addColorStop(0, `rgba(255, 180, 107, ${(0.18 * handoffEmberAlpha).toFixed(3)})`);
    warmDh.addColorStop(0.5, `rgba(255, 180, 107, ${(0.06 * handoffEmberAlpha).toFixed(3)})`);
    warmDh.addColorStop(1, 'rgba(255, 180, 107, 0)');
    ctx.fillStyle = warmDh;
    ctx.beginPath();
    ctx.arc(dx, dy, bandHalf * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // City markers
    ctx.fillStyle = '#FFF1DC';
    ctx.beginPath(); ctx.arc(dx, dy, 2.8 * dpr, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = at >= 0.995 ? '#FFF1DC' : 'rgba(232, 234, 237, 0.72)';
    ctx.beginPath(); ctx.arc(tx, ty, 2.8 * dpr, 0, Math.PI * 2); ctx.fill();

    // 6. Winged man carrying the single warm ember eastward
    const curLL = greatCircle(at);
    const nextLL = greatCircle(Math.min(1, at + 0.01));
    const [mx, my] = toScreen(curLL);
    const [nx, ny] = toScreen(nextLL);
    const angleRad = Math.atan2(ny - my, nx - mx);
    const heading = angleRad + Math.PI * 0.5;
    const manScale = (Math.min(cw, ch) / 560) * 0.072;
    const wingSpread = 1.0 + Math.sin(flapPhase) * 0.14;
    // Slight hover bob when at 0 km
    const bobY = Math.sin(flapPhase * 0.75) * 2.2 * dpr;

    // Ember slightly ahead of the winged man along heading
    const emberDist = Math.max(18 * dpr, 0.036 * dh);
    const ex = mx + Math.cos(angleRad) * emberDist;
    const ey = my + Math.sin(angleRad) * emberDist + bobY;

    if (manPath) {
      ctx.save();
      ctx.translate(mx, my + bobY);
      ctx.rotate(heading);
      ctx.scale(manScale * wingSpread, manScale);

      ctx.fillStyle = 'rgba(5, 7, 12, 0.94)';
      ctx.fill(manPath);

      ctx.strokeStyle = 'rgba(205, 215, 232, 0.42)';
      ctx.lineWidth = 22;
      ctx.stroke(manPath);
      ctx.restore();
    }

    // The ember — the only warm bright point on the unlit land
    if (handoffEmberAlpha > 0.01) {
      const er = Math.max(14 * dpr, 0.032 * dh);
      const eg = ctx.createRadialGradient(ex, ey, 0.5, ex, ey, er);
      eg.addColorStop(0, `rgba(255, 241, 220, ${(0.95 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(0.22, `rgba(255, 180, 107, ${(0.58 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(0.60, `rgba(176, 92, 42, ${(0.18 * handoffEmberAlpha).toFixed(3)})`);
      eg.addColorStop(1, 'rgba(120, 56, 22, 0)');
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 241, 220, ${handoffEmberAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(ex, ey, 2.8 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp city labels with dark outline stroke
    const fs = Math.round(Math.max(12, Math.min(18, cw * 0.013)));
    ctx.font = `600 ${fs}px "Inter", system-ui, sans-serif`;
    ctx.lineWidth = Math.max(3, fs * 0.28);
    ctx.strokeStyle = 'rgba(5, 7, 12, 0.92)';
    ctx.fillStyle = '#E8EAED';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'right';
    ctx.strokeText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    ctx.fillText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    const txOff = tx + 10 * dpr > cw - 82 * dpr ? -10 * dpr : 10 * dpr;
    ctx.textAlign = txOff < 0 ? 'right' : 'left';
    ctx.strokeText('Tokoname', tx + txOff, ty + fs * 1.15);
    ctx.fillText('Tokoname', tx + txOff, ty + fs * 1.15);
  };

  const startTween = (toVal, durMs) => {
    if (reducedMotion) {
      animAt = toVal;
      tweening = false;
      hasFlown = true;
      draw(animAt, 0);
      return;
    }
    tweenFrom = animAt;
    tweenTo = toVal;
    tweenDur = durMs;
    tweenStart = performance.now();
    tweening = Math.abs(tweenTo - tweenFrom) > 0.0005;
    if (!tweening) animAt = tweenTo;
    wake();
  };

  const tick = now => {
    rafId = 0;
    if (!inView || !earthReady) return;
    if (tweening) {
      const p = Math.min(1, (now - tweenStart) / Math.max(1, tweenDur));
      const ease = 1 - Math.pow(1 - p, 3);
      animAt = tweenFrom + (tweenTo - tweenFrom) * ease;
      if (p >= 1) {
        animAt = tweenTo;
        tweening = false;
        hasFlown = true;
      }
    }
    draw(animAt, now * 0.00115);
    if (!reducedMotion) rafId = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (!earthReady) return;
    if (reducedMotion) draw(targetAt, 0);
    else if (!rafId && inView) rafId = requestAnimationFrame(tick);
  };

  window.addEventListener('resize', () => draw(animAt, 0));

  earth.onload = () => {
    earthReady = true;
    if (reducedMotion) animAt = targetAt;
    draw(animAt, 0);
    wake();
  };
  earth.src = 'img/earth-night.webp';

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
      }
    }, { threshold: 0.08 });
    io.observe(canvas);
  } else {
    inView = true;
  }

  window.__FLY_MAP__ = {
    setProgress(at) {
      const clamped = Math.max(0, Math.min(1, Number(at) || 0));
      const prevTarget = targetAt;
      targetAt = clamped;
      if (reducedMotion) {
        animAt = targetAt;
        draw(animAt, 0);
        return;
      }
      if (!hasFlown) {
        if (inView && targetAt > 0.001) {
          animAt = 0;
          startTween(targetAt, 2600);
        } else if (targetAt <= 0.001) {
          animAt = 0;
          draw(0, 0);
        }
      } else if (Math.abs(clamped - prevTarget) > 0.0001 || Math.abs(clamped - animAt) > 0.0001) {
        // Calm bidirectional glide (works both forward AND backward when total decreases)
        startTween(targetAt, 1400);
      }
      wake();
    },
    setBuildPct(pct) {
      buildPct = Math.max(0, Math.min(1, Number(pct) || 0));
      draw(animAt, 0);
    },
    setHandoffEmberAlpha(a) {
      const next = Math.max(0, Math.min(1, Number(a)));
      if (Math.abs(next - handoffEmberAlpha) < 0.01) return;
      handoffEmberAlpha = next;
      draw(animAt, performance.now() * 0.00115);
    },
    triggerFlight() {
      if (!hasFlown && targetAt > 0.001 && !reducedMotion) {
        animAt = 0;
        startTween(targetAt, 2600);
      }
    },
    getDhakaViewportPos() {
      const rect = canvas.getBoundingClientRect();
      const { ox, oy, dw, dh, dpr } = lastGeo;
      const [px, py] = project(DHAKA, dw, dh);
      return {
        x: rect.left + (ox + px) / dpr,
        y: rect.top + (oy + py) / dpr,
      };
    },
    getState() {
      return { targetAt, animAt, buildPct, hasFlown, handoffEmberAlpha, earthReady };
    },
  };
})();
