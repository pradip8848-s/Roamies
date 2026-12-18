// The user's pen on Windows: while the talk keys are held, the voice helper follows the cursor and sends its trail
// here (voice "ink" messages, in global screen points; voice-win/src/ink.rs). Drawn like voice/ink.swift draws it
// on macOS: teal with a dark edge and a soft glow, dimmer until it snaps shut round something (then a glow pulse and
// a tick), and lines that never close fade. The picture sent with what was said is the helper's own capture, with
// the strokes drawn into it; this canvas is left out of captures like the rest of the overlay.
(() => {
  const R = window.Roamie;
  if (!R || typeof document === 'undefined') return;
  // The pen's colours and size, the same as ink.js and voice/ink.swift.
  const ACC = '#78ffe2', EDGE = 'rgba(3,39,34,0.6)', RADIUS = 2.8;
  const reducedMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const loc = (x, y) => [x - (R.origin?.x ?? 0), y - (R.origin?.y ?? 0)];
  const dpr = () => Math.min(1.5, window.devicePixelRatio || 1);
  let wake = 0, cv = null, ctx = null, raf = 0, cur = null, fitFn = null;
  const strokes = [];

  function freeCanvas() {
    if (!cv) return;
    if (fitFn) { removeEventListener('resize', fitFn); fitFn = null; }
    cv.width = 0; cv.height = 0;
    cv.remove();
    cv = null; ctx = null;
  }

  function canvas() {
    if (cv) return;
    cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    Object.assign(cv.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '2147483000' });
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    fitFn = () => {
      if (!cv) return;
      const d = dpr();
      cv.width = Math.round(innerWidth * d);
      cv.height = Math.round(innerHeight * d);
      redraw();
    };
    addEventListener('resize', fitFn);
    fitFn();
  }

  function path(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) { ctx.lineTo(pts[0][0] + 0.01, pts[0][1]); return; }
    // Through the midpoints, so the line stays smooth like the macOS pen.
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.lineTo(pts.at(-1)[0], pts.at(-1)[1]);
  }

  function paint() {
    raf = 0;
    if (document.hidden) return;
    let next = Infinity;
    if (!ctx) return;
    const d = dpr(), t = performance.now();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.lineCap = ctx.lineJoin = 'round';
    let moving = false;
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (s.fadeAt == null && t >= s.createdAt + 30_000) {
        if (cur === s) cur = null;
        fade(s, 350);
      }
      if (s.fadeAt == null) next = Math.min(next, s.createdAt + 30_000);
      let a = s.closed ? 1 : 0.55;
      if (s.fadeAt != null) {
        const k = (t - s.fadeAt) / s.fadeMs;
        if (k >= 1) { strokes.splice(i, 1); continue; }
        if (k > 0) a *= 1 - k;
        if (k >= 0) moving = true;
        else next = Math.min(next, s.fadeAt);
      }
      let halo = 8;
      if (s.pulseAt != null) {
        const k = (t - s.pulseAt) / 320;
        if (k < 1) { halo = 8 + 10 * (k < 0.5 ? k * 2 : 2 - k * 2); moving = true; } else s.pulseAt = null;
      }
      path(s.pts);
      // Zero-shadowBlur layered glow: 5-10x faster on Intel Arc iGPU at 4K.
      ctx.globalAlpha = a * 0.22;
      ctx.strokeStyle = ACC; ctx.lineWidth = RADIUS * 2 + halo; ctx.stroke();
      ctx.globalAlpha = a;
      ctx.strokeStyle = EDGE; ctx.lineWidth = RADIUS * 2 + 2.5; ctx.stroke();
      ctx.strokeStyle = ACC; ctx.lineWidth = RADIUS * 2; ctx.stroke();
    }
    ctx.globalAlpha = 1;
    raf = moving ? requestAnimationFrame(paint) : 0;
    if (!strokes.length) freeCanvas();
    else if (!moving && Number.isFinite(next)) wake = setTimeout(redraw, Math.max(1, next - t));
  }
  const redraw = () => {
    clearTimeout(wake);
    if (!document.hidden && !raf && strokes.length) raf = requestAnimationFrame(paint);
  };
  document.addEventListener?.('visibilitychange', () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0; clearTimeout(wake); freeCanvas();
    } else if (strokes.length) canvas();
  });
  const fade = (s, ms, after = 0) => { s.fadeAt = performance.now() + after; s.fadeMs = reducedMQ.matches ? 120 : ms; };

  R.pen = (m) => {
    if (m.ev === 'start') {
      if (!document.hidden) canvas();
      while (strokes.length >= 24) strokes.shift();
      cur = { pts: [loc(m.x, m.y)], closed: false, createdAt: performance.now() };
      strokes.push(cur);
    } else if (m.ev === 'pt' && cur && cur.pts.length < 2048) {
      cur.pts.push(loc(m.x, m.y));
    } else if (m.ev === 'snap' && cur) {
      // Closed into the loop that starts at `from`; what came before it (the run-up) goes.
      cur.pts = cur.pts.slice(Math.max(0, Math.min(m.from || 0, cur.pts.length - 1))); cur.pts.push(cur.pts[0]);
      cur.closed = true;
      if (!reducedMQ.matches) cur.pulseAt = performance.now();
      R.sfx?.play('tick');
      cur = null;
    } else if (m.ev === 'drop' && cur) { fade(cur, 350); cur = null; }
    else if (m.ev === 'fade') { cur = null; for (const s of strokes) if (s.fadeAt == null) fade(s, 450, (+m.after || 0) * 1000); }
    redraw();
  };
})();
