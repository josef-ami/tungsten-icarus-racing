(() => {
  'use strict';

  const root = document.documentElement;
  const bar = document.querySelector('.bar');
  const sunset = document.querySelector('.sunset');
  const frame = document.querySelector('.sunset-frame');
  const sceneImg = document.querySelector('.sunset-img');
  const wingsBox = document.querySelector('.wings-box');
  const canvas = document.querySelector('.wings-canvas');

  if (!sunset || !frame || !sceneImg || !wingsBox || !canvas) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const params = new URLSearchParams(window.location.search);
  const forceOpening = params.has('opening');

  // Expose debug state hook for deterministic verification (read-only values)
  const state = (window.__WINGS_STATE__ = {
    webgl: false,
    phase: 'init',
    fold: 0,
    leftDeg: 0,
    rightDeg: 0,
    t: 0,
    onScreen: true,
    rafActive: false,
    duration: 9.0
  });

  if (reducedMotion) {
    state.phase = 'reduced-motion';
    return;
  }

  // --- Pure WebGL setup (no library, antialias/preserveDrawingBuffer off for speed) ---
  const drawCounts = (window.__DRAW_COUNTS__ = window.__DRAW_COUNTS__ || {});
  drawCounts.wings = drawCounts.wings || 0;

  let gl = null;
  try {
    gl =
      canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false }) ||
      canvas.getContext('experimental-webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  } catch {
    gl = null;
  }
  if (!gl) {
    state.phase = 'no-webgl';
    return;
  }

  const VS = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  // Left wing = R, right wing = G, body = B.
  // Shoulder pivots in UV: left (0.520, 0.468), right (0.617, 0.468).
  // Ground perspective: divide vertical distances by 0.55 before rotating, multiply after.
  // Color out = mix(white, vec3(0.335, 0.42, 0.57), shadow).
  const FS = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform float uAspect;
    uniform float uLeftRoot;
    uniform float uLeftTip;
    uniform float uRightRoot;
    uniform float uRightTip;

    vec2 rotPt(vec2 p, float a) {
      float c = cos(a);
      float s = sin(a);
      return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    }

    float sampleWing(vec2 uv, vec2 pivot, float rootAngle, float tipAngle, int channel) {
      vec2 g = vec2((uv.x - pivot.x) * uAspect, (uv.y - pivot.y) / 0.55);
      float r = length(g);
      // Normalized distance along wingspan (~0.92 in isotropic ground units)
      float flex = smoothstep(0.06, 0.88, r);
      float a = mix(rootAngle, tipAngle, flex);
      vec2 srcG = rotPt(g, -a);
      vec2 srcUv = vec2(srcG.x / uAspect + pivot.x, srcG.y * 0.55 + pivot.y);
      if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) return 0.0;
      vec3 tex = texture2D(uTex, srcUv).rgb;
      float raw = channel == 0 ? tex.r : tex.g;
      // Suppress WebP compression halos only while actively rotating; at 0 deg match shadow.webp identically
      float rotAmt = clamp(abs(a) * 4.0, 0.0, 1.0);
      float clean = smoothstep(0.05, 0.16, raw);
      float val = mix(raw, clean, rotAmt);
      // Softly fade the inner straight edge only when swung past ~12 deg so no boxy shoulder stub appears
      float hideInner = smoothstep(0.18, 0.45, abs(a));
      if (channel == 0) {
        val *= mix(1.0, smoothstep(0.515, 0.488, srcUv.x), hideInner);
      } else {
        val *= mix(1.0, smoothstep(0.622, 0.649, srcUv.x), hideInner);
      }
      return val;
    }

    void main() {
      float body = texture2D(uTex, vUv).b;
      float leftW = sampleWing(vUv, vec2(0.520, 0.468), uLeftRoot, uLeftTip, 0);
      float rightW = sampleWing(vUv, vec2(0.617, 0.468), uRightRoot, uRightTip, 1);
      float shadow = max(body, max(leftW, rightW));
      vec3 col = mix(vec3(1.0), vec3(0.335, 0.42, 0.57), shadow);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('Wings shader error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, VS);
  const fs = compile(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) {
    state.phase = 'shader-failed';
    return;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    state.phase = 'link-failed';
    return;
  }

  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const locTex = gl.getUniformLocation(prog, 'uTex');
  const locAspect = gl.getUniformLocation(prog, 'uAspect');
  const locLR = gl.getUniformLocation(prog, 'uLeftRoot');
  const locLT = gl.getUniformLocation(prog, 'uLeftTip');
  const locRR = gl.getUniformLocation(prog, 'uRightRoot');
  const locRT = gl.getUniformLocation(prog, 'uRightTip');

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.uniform1i(locTex, 0);

  let texReady = false;
  let texAspect = 972 / 463;

  const resizeCanvas = () => {
    const rect = wingsBox.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    // Keep tex aspect accurate to the actual image grid (wings.webp is 972x463)
    gl.uniform1f(locAspect, texAspect);
  };

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const easeOutCubic = t => 1 - Math.pow(1 - clamp(t), 3);
  const easeInOutCubic = t => {
    const c = clamp(t);
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
  };
  const easeOutBack = t => {
    const c = clamp(t);
    const c1 = 0.72;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
  };

  // Sign convention in screen-down Y coordinates:
  // Feet are at SMALLER y (top of box, y ≈ 0.02); head is at LARGER y (bottom of box, y ≈ 0.72).
  // Left wing extends toward (-x, +y). Rotating it TOWARD the feet (upward/inward toward -y) is CLOCKWISE (+angle).
  // Right wing extends toward (+x, +y). Rotating it TOWARD the feet (upward/inward toward -y) is COUNTER-CLOCKWISE (-angle).
  const DEG = Math.PI / 180;
  const FOLD_DEG = 82;
  const FOLD_TIP_DEG = 96;

  let lastLR = 0, lastLT = 0, lastRR = 0, lastRT = 0;
  const drawFrame = (leftRootDeg, leftTipDeg, rightRootDeg, rightTipDeg) => {
    if (!texReady) return;
    lastLR = leftRootDeg; lastLT = leftTipDeg; lastRR = rightRootDeg; lastRT = rightTipDeg;
    gl.uniform1f(locLR, leftRootDeg * DEG);
    gl.uniform1f(locLT, leftTipDeg * DEG);
    gl.uniform1f(locRR, rightRootDeg * DEG);
    gl.uniform1f(locRT, rightTipDeg * DEG);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    drawCounts.wings++;
    state.leftDeg = +leftRootDeg.toFixed(2);
    state.rightDeg = +rightRootDeg.toFixed(2);
  };
  state.redraw = () => drawFrame(lastLR, lastLT, lastRR, lastRT);

  // Compute the opening camera transform so the folded winged shadow fills bare tarmac
  // with ZERO exposed background strip on any edge.
  const computeStartTransform = () => {
    const fw = frame.offsetWidth;
    const fh = frame.offsetHeight;
    const bx = wingsBox.offsetLeft;
    const by = wingsBox.offsetTop;
    const bw = wingsBox.offsetWidth;
    const bh = wingsBox.offsetHeight;
    const isPhone = window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;

    // Focus point: center of wings/shoulders on bare tarmac
    const fx = bx + bw * 0.568;
    const fy = by + bh * (isPhone ? 0.50 : 0.44);
    const scale = isPhone ? 1.65 : 1.72;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetX = vw * 0.5;
    const targetY = vh * (isPhone ? 0.58 : 0.52);

    const frameRectLeft = frame.offsetLeft;
    const frameRectTop = frame.offsetTop;

    let tx = targetX - frameRectLeft - fx * scale;
    let ty = targetY - frameRectTop - fy * scale;

    // Strictly clamp so transformed frame always covers [0, vw] x [0, vh]
    const minTx = vw - frameRectLeft - fw * scale;
    const maxTx = -frameRectLeft;
    const minTy = vh - frameRectTop - fh * scale;
    const maxTy = -frameRectTop;
    if (minTx <= maxTx) tx = clamp(tx, minTx, maxTx);
    if (minTy <= maxTy) ty = clamp(ty, minTy, maxTy);

    return { tx, ty, scale };
  };

  const applyCameraTransform = camProgress => {
    if (camProgress >= 0.9999) {
      frame.style.transform = '';
      frame.classList.add('settled');
      return;
    }
    const { tx, ty, scale } = startCam;
    const s = scale + (1 - scale) * camProgress;
    const x = tx * (1 - camProgress);
    const y = ty * (1 - camProgress);
    frame.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
    frame.classList.remove('settled');
  };

  const r1El = document.querySelector('.sunset-title .r1');
  const r2El = document.querySelector('.sunset-title .r2');
  const lowerEl = document.querySelector('.sunset-lower');
  const capEl = document.querySelector('.sunset-caption');
  const scrimEl = document.querySelector('.sunset-scrim');
  const skipBtn = document.querySelector('#opening-skip');

  // 9-second multi-beat opening timeline:
  //   0.0 - 1.5 s : still close-up on folded shadow; team line + Skip button readable
  //   1.5 - 4.5 s : "Round 1: Icarus" fades in while wings open slowly
  //   4.5 - 6.0 s : hold (nothing new appears)
  //   6.0 - 9.0 s : camera pulls back, "Round 2: Meghnad" arrives, then rest of copy + menu
  const OPENING_DURATION = 9.0;
  const FINISH_DURATION = 0.8;

  const openingCameraProgress = t => easeInOutCubic((t - 6.0) / 2.35);

  const openingOpacities = t => ({
    r1: easeOutCubic((t - 1.5) / 0.7),
    r2: easeOutCubic((t - 6.45) / 1.0),
    rest: easeOutCubic((t - 7.55) / 1.25),
    bar: easeOutCubic((t - 7.75) / 1.1),
    scrim: 0.82 + 0.18 * easeOutCubic((t - 6.0) / 1.8),
    skip: 1 - easeOutCubic((t - 7.8) / 0.75)
  });

  const setOpacities = ops => {
    if (r1El) r1El.style.opacity = ops.r1.toFixed(3);
    if (r2El) r2El.style.opacity = ops.r2.toFixed(3);
    if (lowerEl) lowerEl.style.opacity = ops.rest.toFixed(3);
    if (capEl) capEl.style.opacity = ops.rest.toFixed(3);
    if (bar) bar.style.opacity = ops.bar.toFixed(3);
    if (scrimEl) scrimEl.style.opacity = ops.scrim.toFixed(3);
    if (skipBtn) {
      skipBtn.style.opacity = ops.skip.toFixed(3);
      skipBtn.style.pointerEvents = ops.skip > 0.05 ? 'auto' : 'none';
    }
  };

  const applyOpeningOpacity = t => setOpacities(openingOpacities(t));

  const clearOpeningStyles = () => {
    root.classList.remove('is-opening');
    [r1El, r2El, lowerEl, capEl, bar, scrimEl, skipBtn].forEach(el => {
      if (el) el.style.opacity = '';
    });
    if (skipBtn) skipBtn.style.pointerEvents = '';
    frame.style.transform = '';
    frame.classList.add('settled');
  };

  // Animation loop state
  let mode = 'idle'; // 'opening' | 'finishing' | 'idle'
  let manualSeek = false;
  let openingStart = 0;
  let finishStart = 0;
  let finishSnap = null;
  let idleStart = 0;
  let startCam = { tx: 0, ty: 0, scale: 1 };
  let onScreen = true;
  let rafId = 0;
  let unbindFinish = null;

  const stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    state.rafActive = false;
  };

  const startLoop = () => {
    if (!rafId && !manualSeek && texReady && onScreen && !document.hidden) {
      state.rafActive = true;
      rafId = requestAnimationFrame(tick);
    }
  };

  const idleBeat = elapsedSec => {
    // One slow, gentle wing beat every ~6.5 seconds
    const period = 6.5;
    const uRoot = (elapsedSec % period) / period;
    const uTip = ((elapsedSec - 0.16 + period) % period) / period;
    // Smooth breath: rises softly during first 35% of cycle, settles back gently
    const wave = u => Math.pow(Math.sin(u * Math.PI * 2) * 0.5 + 0.5, 1.35) - 0.35;
    const rootAmp = 4.2;
    const tipAmp = 7.4;
    const lr = wave(uRoot) * rootAmp;
    const lt = wave(uTip) * tipAmp;
    return { lr, lt, rr: -lr, rt: -lt };
  };

  const openingAngles = t => {
    // 0.0 - 1.5 s: completely folded and still
    // 1.5 - 4.5 s: slow, deliberate unfold (tips lag ~0.32s behind roots, settling at 4.5 s)
    // 4.5 - 9.0 s: flat (0 deg) through the hold and camera pullback
    const pRoot = easeInOutCubic((t - 1.5) / 2.68);
    const pTip = easeInOutCubic((t - 1.82) / 2.68);
    const rootFold = (1 - pRoot) * FOLD_DEG;
    const tipFold = (1 - pTip) * FOLD_TIP_DEG;
    return { lr: rootFold, lt: tipFold, rr: -rootFold, rt: -tipFold };
  };

  const lerp = (a, b, u) => a + (b - a) * u;

  const tick = now => {
    rafId = 0;
    if (!onScreen || document.hidden || manualSeek) {
      state.rafActive = false;
      return;
    }

    if (mode === 'opening') {
      if (!openingStart) openingStart = now;
      const t = Math.min(OPENING_DURATION, (now - openingStart) / 1000);
      state.t = +t.toFixed(3);
      state.phase = 'opening';

      const camP = openingCameraProgress(t);
      applyCameraTransform(camP);
      applyOpeningOpacity(t);

      const { lr, lt, rr, rt } = openingAngles(t);
      state.fold = +(Math.abs(lr) / FOLD_DEG).toFixed(3);
      drawFrame(lr, lt, rr, rt);

      if (t >= OPENING_DURATION) {
        mode = 'idle';
        idleStart = now;
        if (unbindFinish) { unbindFinish(); unbindFinish = null; }
        clearOpeningStyles();
        state.phase = 'idle';
        state.fold = 0;
      }
    } else if (mode === 'finishing' && finishSnap) {
      const fp = Math.min(1, (now - finishStart) / (FINISH_DURATION * 1000));
      const u = easeOutCubic(fp);
      const t = lerp(finishSnap.t, OPENING_DURATION, u);
      state.t = +t.toFixed(3);
      state.phase = 'finishing';

      applyCameraTransform(lerp(finishSnap.camP, 1, u));
      setOpacities({
        r1: lerp(finishSnap.ops.r1, 1, u),
        r2: lerp(finishSnap.ops.r2, 1, u),
        rest: lerp(finishSnap.ops.rest, 1, u),
        bar: lerp(finishSnap.ops.bar, 1, u),
        scrim: lerp(finishSnap.ops.scrim, 1, u),
        skip: lerp(finishSnap.ops.skip, 0, Math.min(1, fp * 2.2))
      });

      const lr = lerp(finishSnap.angles.lr, 0, u);
      const lt = lerp(finishSnap.angles.lt, 0, u);
      const rr = lerp(finishSnap.angles.rr, 0, u);
      const rt = lerp(finishSnap.angles.rt, 0, u);
      state.fold = +(Math.abs(lr) / FOLD_DEG).toFixed(3);
      drawFrame(lr, lt, rr, rt);

      if (fp >= 1) {
        mode = 'idle';
        finishSnap = null;
        idleStart = now;
        clearOpeningStyles();
        state.phase = 'idle';
        state.fold = 0;
      }
    } else {
      if (!idleStart) idleStart = now;
      const elapsed = (now - idleStart) / 1000;
      state.t = +elapsed.toFixed(3);
      const { lr, lt, rr, rt } = idleBeat(elapsed);
      drawFrame(lr, lt, rr, rt);
    }

    startLoop();
  };

  const finishImmediately = () => {
    if (unbindFinish) { unbindFinish(); unbindFinish = null; }
    mode = 'idle';
    finishSnap = null;
    idleStart = performance.now();
    clearOpeningStyles();
    state.phase = 'idle';
    state.fold = 0;
    if (texReady) drawFrame(0, 0, 0, 0);
  };

  const triggerFinish = () => {
    if (mode !== 'opening') return;
    if (!onScreen || window.scrollY > window.innerHeight * 0.45) {
      finishImmediately();
      return;
    }
    if (unbindFinish) { unbindFinish(); unbindFinish = null; }
    const tNow = state.t;
    finishSnap = {
      t: tNow,
      camP: openingCameraProgress(tNow),
      ops: openingOpacities(tNow),
      angles: openingAngles(tNow)
    };
    mode = 'finishing';
    finishStart = performance.now();
    startLoop();
  };

  // Expose deterministic seek helper for tests and frame captures (1s, 4s, 6s, 9s)
  state.seekOpening = tSec => {
    if (!texReady) return false;
    manualSeek = true;
    stopLoop();
    const t = clamp(Number(tSec) || 0, 0, OPENING_DURATION);
    startCam = computeStartTransform();
    state.t = +t.toFixed(3);
    if (t < OPENING_DURATION) {
      mode = 'opening';
      state.phase = 'opening';
      root.classList.add('is-opening');
      applyCameraTransform(openingCameraProgress(t));
      applyOpeningOpacity(t);
      const { lr, lt, rr, rt } = openingAngles(t);
      state.fold = +(Math.abs(lr) / FOLD_DEG).toFixed(3);
      drawFrame(lr, lt, rr, rt);
    } else {
      mode = 'idle';
      state.phase = 'idle';
      state.fold = 0;
      clearOpeningStyles();
      drawFrame(0, 0, 0, 0);
    }
    return true;
  };
  state.triggerFinish = triggerFinish;

  const bindFinishListeners = () => {
    let wheelAccum = 0;
    let lastWheelMs = 0;
    let touchOrigin = null;
    let mouseDownPt = null;
    const ignoredKeys = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Dead', 'Fn']);

    const finish = () => {
      triggerFinish();
    };

    const onSkipClick = e => {
      e.stopPropagation();
      finish();
    };

    const onWheel = e => {
      const now = performance.now();
      if (now - lastWheelMs > 400) wheelAccum = 0;
      lastWheelMs = now;
      wheelAccum += Math.abs(e.deltaY) + Math.abs(e.deltaX);
      if (wheelAccum >= 65) finish();
    };

    const onScroll = () => {
      if (window.scrollY >= 45) finish();
    };

    const onTouchStart = e => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchOrigin = { x: t.clientX, y: t.clientY, time: performance.now(), moved: 0 };
    };

    const onTouchMove = e => {
      if (!touchOrigin || !e.touches.length) return;
      const t = e.touches[0];
      const d = Math.hypot(t.clientX - touchOrigin.x, t.clientY - touchOrigin.y);
      if (d > touchOrigin.moved) touchOrigin.moved = d;
      if (d >= 36) finish();
    };

    const onTouchEnd = () => {
      if (!touchOrigin) return;
      const elapsed = performance.now() - touchOrigin.time;
      const moved = touchOrigin.moved;
      touchOrigin = null;
      // Clear deliberate tap (not an accidental palm rest or tiny wobble)
      if (elapsed <= 320 && moved < 14) finish();
    };

    const onPointerDown = e => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      mouseDownPt = { x: e.clientX, y: e.clientY, time: performance.now() };
    };

    const onPointerUp = e => {
      if (!mouseDownPt || e.pointerType !== 'mouse') return;
      const d = Math.hypot(e.clientX - mouseDownPt.x, e.clientY - mouseDownPt.y);
      const elapsed = performance.now() - mouseDownPt.time;
      mouseDownPt = null;
      if (d < 16 && elapsed < 500) finish();
    };

    const onKeyDown = e => {
      if (ignoredKeys.has(e.key)) return;
      finish();
    };

    if (skipBtn) skipBtn.addEventListener('click', onSkipClick);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });

    unbindFinish = () => {
      if (skipBtn) skipBtn.removeEventListener('click', onSkipClick);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  };

  // Pause rendering when wings box leaves viewport; if scrolled past during opening, clear opening styles immediately
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      entries => {
        onScreen = entries.some(e => e.isIntersecting);
        state.onScreen = onScreen;
        if (onScreen) {
          startLoop();
        } else {
          if (mode === 'opening' || mode === 'finishing') finishImmediately();
          stopLoop();
        }
      },
      { threshold: 0 }
    );
    io.observe(wingsBox);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (onScreen) startLoop();
  });

  window.addEventListener('resize', () => {
    resizeCanvas();
    if (texReady && mode === 'idle') {
      const { lr, lt, rr, rt } = idleBeat(idleStart ? (performance.now() - idleStart) / 1000 : 0);
      drawFrame(lr, lt, rr, rt);
    } else if (texReady && mode === 'opening') {
      startCam = computeStartTransform();
    }
  });

  // Load both scene image and wings mask; only run opening if scene loads within 4s
  let alreadySeen = false;
  try {
    alreadySeen = !forceOpening && sessionStorage.getItem('tir-opened') === '1';
  } catch {
    alreadySeen = false;
  }

  const startTime = performance.now();
  const waitScene = new Promise(resolve => {
    if (sceneImg.complete && sceneImg.naturalWidth > 0) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), 4000);
    const done = ok => {
      clearTimeout(timer);
      resolve(ok);
    };
    sceneImg.addEventListener('load', () => done(true), { once: true });
    sceneImg.addEventListener('error', () => done(false), { once: true });
  });

  const wingsImg = new Image();
  const waitWings = new Promise(resolve => {
    wingsImg.onload = () => resolve(true);
    wingsImg.onerror = () => resolve(false);
    wingsImg.src = 'img/sunset/wings.webp';
  });

  Promise.all([waitScene, waitWings]).then(([sceneOk, wingsOk]) => {
    if (!wingsOk) {
      state.phase = 'wings-load-failed';
      return;
    }
    texAspect = wingsImg.naturalWidth / wingsImg.naturalHeight;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wingsImg);
    texReady = true;
    state.webgl = true;
    resizeCanvas();

    const loadElapsed = performance.now() - startTime;
    const shouldOpen = !alreadySeen && sceneOk && loadElapsed <= 4000 && window.scrollY < 40;

    if (shouldOpen) {
      try {
        if (!forceOpening) sessionStorage.setItem('tir-opened', '1');
      } catch {}
      startCam = computeStartTransform();
      mode = 'opening';
      root.classList.add('is-opening');
      applyCameraTransform(0);
      applyOpeningOpacity(0);
      const { lr, lt, rr, rt } = openingAngles(0);
      drawFrame(lr, lt, rr, rt);
      root.classList.add('has-webgl');
      bindFinishListeners();
      openingStart = 0;
      startLoop();
    } else {
      mode = 'idle';
      clearOpeningStyles();
      idleStart = performance.now();
      drawFrame(0, 0, 0, 0);
      root.classList.add('has-webgl');
      startLoop();
    }
  });
})();
