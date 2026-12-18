// High-DPI Iron Man JARVIS Holographic Optical Renderer (replaces chunky LED pixel matrix for look === 'jarvis').
// Renders razor-sharp anti-aliased Stark-tech concentric optical rings, 3D geodesic neural core,
// live voice-reactive radial spectrum, and an animated Holographic JARVIS Cursor-Head with click ripples.
(() => {
  const R = (window.Roamie = window.Roamie || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Precomputed Fibonacci sphere points for smooth 3D geodesic hologram shell
  const NODES = Array.from({ length: 140 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 140;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.3999632;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });

  // Frame-rate independent attack/release. Keep one envelope per ray through short FFT gaps.
  const bands = new Float32Array(48);
  let level = 0, lastState = null, lastTime = null;
  const follow = (from, to, gain) => from + (to - from) * gain;
  function voiceLevel(st) {
    const dt = clamp((st.t - lastTime) || st.dt || 0.016, 0.001, 0.1);
    lastTime = st.t;
    lastState = st;
    const target = voiceTarget(st);
    level = follow(level, Number.isFinite(target) ? target : 0, 1 - Math.exp(-dt / (target > level ? 0.035 : 0.12)));
    return level;
  }
  function voiceTarget(st) {
    const t = st.t || 0;
    if (st.mode === 'talk' && st.voice != null) return clamp(0.28 + st.voice * 0.95, 0, 1);
    if (st.mode === 'talk') return clamp(0.45 + 0.35 * Math.abs(Math.sin(t * 11.3)) * Math.abs(Math.sin(t * 2.9 + 1)) + 0.2 * Math.sin(t * 23), 0, 1);
    if (st.mode === 'listen') return clamp(st.heard ?? (0.4 + 0.32 * Math.abs(Math.sin(t * 4.6))), 0, 1);
    if (st.mode === 'think') return 0.38 + 0.12 * Math.sin(t * 6.5);
    return 0.14 + 0.05 * Math.sin(t * 1.6);
  }

  function paletteFor(st) {
    if (st.mode === 'think') return { main: '#00e5ff', bright: '#e0faff', accent: '#ff9800', glow: 'rgba(0, 229, 255, 0.55)' };
    if (st.mode === 'listen') return { main: '#22f3ff', bright: '#ffffff', accent: '#38bdf8', glow: 'rgba(34, 243, 255, 0.72)' };
    if (st.mode === 'talk') return { main: '#00d8ff', bright: '#e6fdff', accent: '#ffb020', glow: 'rgba(0, 216, 255, 0.65)' };
    if (st.act === 'upset') return { main: '#ff5252', bright: '#ffe5e5', accent: '#ff9800', glow: 'rgba(255, 82, 82, 0.55)' };
    return { main: '#00d4ff', bright: '#ccf7ff', accent: '#ff8c1a', glow: 'rgba(0, 212, 255, 0.42)' };
  }

  function drawSegmentedRing(ctx, r, segments, gapRad, rot, width, color, alpha = 1) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    const step = TAU / segments;
    for (let i = 0; i < segments; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, r, rot + i * step + gapRad / 2, rot + (i + 1) * step - gapRad / 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTicks(ctx, rInner, rOuter, count, rot, width, color, alpha = 0.55) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const a = rot + (i / count) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const ext = i % 4 === 0 ? 2.5 : 0;
      ctx.moveTo(ca * rInner, sa * rInner);
      ctx.lineTo(ca * (rOuter + ext), sa * (rOuter + ext));
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSphere(ctx, bx, by, rad, st) {
    const t = st.t || 0;
    const v = voiceLevel(st);
    const pal = paletteFor(st);
    const sleepy = (st.sleepy || 0) > 0.5;
    const spinRate = st.mode === 'think' ? 1.8 : st.act === 'hype' ? 2.8 : sleepy ? 0.12 : 0.42;
    st.holoSpin = (st.holoSpin ?? 0) + spinRate * (st.dt || 0.016);
    const spin = st.holoSpin;
    const breath = 1 + (sleepy ? 0.025 : 0.018) * Math.sin(t * 1.8) + v * 0.06;
    const r = Math.max(18, rad * 1.06 * breath);

    ctx.save();
    ctx.translate(bx, by);
    ctx.imageSmoothingEnabled = true;

    // 1. Volumetric outer obsidian + cyan plasma aura
    const aura = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r * 1.72);
    aura.addColorStop(0, 'rgba(0, 229, 255, 0.34)');
    aura.addColorStop(0.45, 'rgba(0, 150, 210, 0.16)');
    aura.addColorStop(0.75, 'rgba(3, 12, 24, 0.12)');
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.72, 0, TAU);
    ctx.fill();

    // 2. Dark translucent holographic glass sphere backing for razor-sharp contrast over bright desktop apps
    const glass = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.05, 0, 0, r * 0.96);
    glass.addColorStop(0, 'rgba(8, 34, 52, 0.72)');
    glass.addColorStop(0.72, 'rgba(3, 14, 24, 0.78)');
    glass.addColorStop(1, 'rgba(0, 195, 255, 0.24)');
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.96, 0, TAU);
    ctx.fill();

    // 3. Live 48-ray voice-reactive radial spectrum halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bars = bands.length;
    ctx.strokeStyle = pal.main;
    ctx.lineWidth = Math.max(1.1, r * 0.032);
    ctx.lineCap = 'round';
    const spec = st.mode === 'talk' || st.voice != null ? R.voiceOut?.spectrum?.(bars) : null;
    const dt = clamp(st.dt || 0.016, 0.001, 0.1);
    const rise = 1 - Math.exp(-dt / 0.032), fall = 1 - Math.exp(-dt / 0.115);
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * TAU + spin * 0.25;
      const synth = 0.5 + 0.5 * Math.sin(i * 0.9 + t * (st.mode === 'talk' ? 13 : 5)) * Math.cos(i * 0.45 - t * 3.7);
      const target = Number.isFinite(spec?.[i]) ? clamp(spec[i], 0.08, 1) : synth * v * 0.73;
      const wave = bands[i] = follow(bands[i], target, target > bands[i] ? rise : fall);
      const len = r * (0.06 + 0.44 * wave);
      const r0 = r * 1.04;
      const r1 = r0 + len;
      ctx.globalAlpha = 0.3 + 0.68 * wave;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();

    // 4. Concentric Stark counter-rotating optical rings & calibration ticks
    drawSegmentedRing(ctx, r * 1.32, 3, 0.55, -spin * 0.6, 1.4, pal.accent, st.mode === 'think' ? 0.85 : 0.42);
    drawTicks(ctx, r * 1.18, r * 1.24, 36, spin * 0.2, 0.9, pal.main, 0.42);
    drawSegmentedRing(ctx, r * 1.0, 6, 0.22, spin * 0.85, 2.0, pal.main, 0.88);
    drawSegmentedRing(ctx, r * 0.82, 4, 0.38, -spin * 1.15, 1.5, pal.bright, 0.65);
    drawSegmentedRing(ctx, r * 0.64, 12, 0.14, spin * 1.5, 1.1, pal.main, 0.5);

    // 5. 3D-projected geodesic neural points with smooth Fresnel rim depth
    const yaw = spin + (st.look?.[0] || 0) * 0.55;
    const pitch = -0.35 + (st.look?.[1] || 0) * 0.28;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < NODES.length; i++) {
      const p = NODES[i];
      const ripple = 1 + v * 0.14 * Math.sin(p[1] * 6 - t * 8 + i * 0.2);
      const x1 = p[0] * cyw + p[2] * syw;
      const z1 = -p[0] * syw + p[2] * cyw;
      const y2 = p[1] * cp - z1 * sp;
      const z2 = p[1] * sp + z1 * cp;
      if (z2 < -0.2) continue;
      const px = x1 * r * 0.72 * ripple;
      const py = y2 * r * 0.72 * ripple;
      const depth = clamp((z2 + 0.2) / 1.2, 0, 1);
      const ptR = Math.max(0.75, r * (0.018 + 0.022 * depth));
      ctx.fillStyle = depth > 0.75 ? pal.bright : pal.main;
      ctx.globalAlpha = 0.18 + 0.72 * depth;
      ctx.beginPath();
      ctx.arc(px, py, ptR, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 6. Sculpted Iron Man Mark-85 Suit Head inside the round Stark holographic orb (zero shadowBlur!)
    const open = clamp(st.open ?? 1, 0.12, 1);
    const hx = (st.look?.[0] || 0) * r * 0.11;
    const hy = (st.look?.[1] || 0) * r * 0.08;
    const headScale = (r / 27) * (sleepy ? 0.88 : 1.0 + v * 0.035);
    const headTilt = clamp((st.look?.[0] || 0) * 0.16, -0.2, 0.2);

    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(headTilt);
    ctx.scale(headScale, headScale);

    // Subtle Arc-Reactor backing halo directly behind helmet
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const reactor = ctx.createRadialGradient(0, -1, 1, 0, 0, 21);
    reactor.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    reactor.addColorStop(0.35, 'rgba(0, 229, 255, 0.28)');
    reactor.addColorStop(0.75, 'rgba(255, 165, 32, 0.10)');
    reactor.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = reactor;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Outer Mark-85 Crimson-Alloy Helmet Shell
    const drawSuitOuter = () => {
      ctx.beginPath();
      ctx.moveTo(0, -17.5);      // crown center
      ctx.lineTo(10.2, -14.2);   // upper right brow bevel
      ctx.lineTo(14.0, -5.8);    // right temple
      ctx.lineTo(13.0, 4.6);     // right cheekbone
      ctx.lineTo(8.0, 13.6);     // right jaw
      ctx.lineTo(3.5, 16.8);     // right chin corner
      ctx.lineTo(-3.5, 16.8);    // left chin corner
      ctx.lineTo(-8.0, 13.6);    // left jaw
      ctx.lineTo(-13.0, 4.6);    // left cheekbone
      ctx.lineTo(-14.0, -5.8);   // left temple
      ctx.lineTo(-10.2, -14.2);  // upper left brow bevel
      ctx.closePath();
    };
    const armorGrad = ctx.createLinearGradient
      ? ctx.createLinearGradient(-12, -16, 12, 16)
      : ctx.createRadialGradient(0, -4, 1, 0, 2, 18);
    armorGrad.addColorStop(0, 'rgba(182, 32, 42, 0.90)');
    armorGrad.addColorStop(0.45, 'rgba(116, 18, 28, 0.92)');
    armorGrad.addColorStop(1, 'rgba(54, 12, 22, 0.94)');
    drawSuitOuter();
    ctx.fillStyle = armorGrad;
    ctx.fill();

    // Gold-Titanium Sculpted Faceplate Mask (iconic Iron Man center plate)
    const drawFaceplate = () => {
      ctx.beginPath();
      ctx.moveTo(-4.8, -14.6);
      ctx.lineTo(-3.5, -7.8);
      ctx.lineTo(3.5, -7.8);
      ctx.lineTo(4.8, -14.6);
      ctx.lineTo(9.4, -11.4);
      ctx.lineTo(11.4, -4.4);
      ctx.lineTo(9.2, 3.6);
      ctx.lineTo(6.2, 11.4);
      ctx.lineTo(2.8, 13.6);
      ctx.lineTo(-2.8, 13.6);
      ctx.lineTo(-6.2, 11.4);
      ctx.lineTo(-9.2, 3.6);
      ctx.lineTo(-11.4, -4.4);
      ctx.lineTo(-9.4, -11.4);
      ctx.closePath();
    };
    const goldGrad = ctx.createLinearGradient
      ? ctx.createLinearGradient(0, -14, 0, 14)
      : ctx.createRadialGradient(0, -4, 1, 0, 2, 15);
    goldGrad.addColorStop(0, 'rgba(255, 214, 102, 0.92)');
    goldGrad.addColorStop(0.5, 'rgba(218, 152, 42, 0.90)');
    goldGrad.addColorStop(1, 'rgba(148, 92, 22, 0.92)');
    drawFaceplate();
    ctx.fillStyle = goldGrad;
    ctx.fill();

    // Crisp holographic cyan rim + faceplate armor seams
    ctx.strokeStyle = pal.main;
    ctx.lineWidth = 1.45;
    ctx.globalAlpha = 0.92;
    drawSuitOuter();
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(24, 14, 12, 0.65)';
    ctx.lineWidth = 0.85;
    drawFaceplate();
    ctx.stroke();

    // Chin mouth-slit & cheek armor contours
    ctx.strokeStyle = 'rgba(18, 12, 14, 0.72)';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(-5.2, 8.6);
    ctx.lineTo(-2.8, 10.2);
    ctx.lineTo(2.8, 10.2);
    ctx.lineTo(5.2, 8.6);
    ctx.moveTo(-10.4, 1.2);
    ctx.lineTo(-6.6, 4.4);
    ctx.moveTo(10.4, 1.2);
    ctx.lineTo(6.6, 4.4);
    ctx.stroke();

    // Dual Glowing Stark Optical Visor Eyes (track cursor, blink, flare when speaking)
    const eyeSlant = st.mode === 'think' ? 1.5 : st.act === 'upset' ? 2.1 : 0.95;
    const gazeX = clamp((st.look?.[0] || 0) * 1.1, -1.2, 1.2);
    const gazeY = clamp((st.look?.[1] || 0) * 0.7, -0.8, 0.8);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1, 1]) {
      const ex = side * 5.2 + gazeX;
      const ey = -2.0 + gazeY;
      const eg = ctx.createRadialGradient(ex, ey, 0.4, ex, ey, 6.2);
      eg.addColorStop(0, '#ffffff');
      eg.addColorStop(0.42, pal.main);
      eg.addColorStop(1, 'rgba(0, 229, 255, 0)');
      ctx.globalAlpha = 0.76 + v * 0.24;
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex, ey, 6.2, 0, TAU);
      ctx.fill();

      const eh = 1.95 * open;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.98;
      ctx.beginPath();
      ctx.moveTo(ex - side * 3.5, ey - eh + eyeSlant * 0.42);
      ctx.lineTo(ex + side * 3.2, ey - eh - eyeSlant * 0.42);
      ctx.lineTo(ex + side * 2.5, ey + eh - eyeSlant * 0.25);
      ctx.lineTo(ex - side * 2.9, ey + eh + eyeSlant * 0.25);
      ctx.closePath();
      ctx.fill();
    }

    // Voice-reactive Arc-Light Chin Acoustic Equalizer (pulses cleanly when JARVIS talks/listens)
    if (st.mode === 'talk' || st.mode === 'listen' || v > 0.24) {
      for (let i = 0; i < 5; i++) {
        const ox = (i - 2) * 1.9;
        const wave = 0.35 + 0.65 * Math.abs(Math.sin(t * (st.mode === 'talk' ? 16 : 7) + i * 1.1));
        const bh = 0.8 + v * 2.8 * wave * (1 - Math.abs(i - 2) * 0.16);
        ctx.strokeStyle = i === 2 ? '#ffffff' : pal.main;
        ctx.globalAlpha = 0.55 + v * 0.42;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(ox, 12.2 - bh * 0.5);
        ctx.lineTo(ox, 12.2 + bh * 0.5);
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.restore();

    // 7. Thinking orbital scanner beam (layered additive glow — zero GPU shadowBlur stall!)
    if (st.mode === 'think') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sweep = t * 3.6;
      ctx.lineCap = 'round';
      ctx.strokeStyle = pal.accent;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.12, sweep, sweep + 1.05);
      ctx.stroke();
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.12, sweep, sweep + 1.05);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  // Smoothed velocity trail & click shockwave ripples for visible JARVIS cursor actions
  const trail = [];
  const MAX_TRAIL = 16;
  const ripples = []; // { x, y, age, dur }
  let prevHead = null;
  let smoothVx = 0, smoothVy = 0;

  function drawRipples(ctx, dt) {
    if (!ripples.length) return;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      const u = clamp(rp.age / rp.dur, 0, 1);
      const ease = 1 - Math.pow(1 - u, 3);
      const alpha = (1 - u) * (1 - u);
      const rOuter = 8 + ease * 36;
      const rInner = 4 + ease * 22;

      ctx.save();
      ctx.translate(rp.x, rp.y);
      ctx.globalCompositeOperation = 'lighter';

      // Outer cyan plasma shockwave ring
      ctx.strokeStyle = '#00e5ff';
      ctx.globalAlpha = alpha * 0.92;
      ctx.lineWidth = Math.max(0.8, 2.8 * (1 - u));
      ctx.beginPath();
      ctx.arc(0, 0, rOuter, 0, TAU);
      ctx.stroke();

      // Inner amber tactical lock ring
      ctx.strokeStyle = '#ff9800';
      ctx.globalAlpha = alpha * 0.8;
      ctx.lineWidth = Math.max(0.7, 1.8 * (1 - u));
      ctx.beginPath();
      ctx.arc(0, 0, rInner, 0, TAU);
      ctx.stroke();

      // Central flash burst
      if (u < 0.45) {
        const flashA = (1 - u / 0.45) * 0.85;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 14 * (1 - u));
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.5, '#00e5ff');
        g.addColorStop(1, 'rgba(0, 229, 255, 0)');
        ctx.globalAlpha = flashA;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 14 * (1 - u), 0, TAU);
        ctx.fill();
      }

      // 4 diagonal target lock chevrons snapping inward then fading
      const br = 12 + (1 - ease) * 14;
      ctx.strokeStyle = '#e0faff';
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 1.4;
      for (let q = 0; q < 4; q++) {
        ctx.save();
        ctx.rotate(q * (TAU / 4) + TAU / 8);
        ctx.beginPath();
        ctx.moveTo(br + 4, -3);
        ctx.lineTo(br, 0);
        ctx.lineTo(br + 4, 3);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
      rp.age += dt;
      if (rp.age >= rp.dur) ripples.splice(i, 1);
    }
    ctx.restore();
  }

  function drawCursorHead(ctx, bx, by, hx, hy, st) {
    const t = st.t || 0;
    const dt = st.dt || 0.016;
    const v = voiceLevel(st);
    const pal = paletteFor(st);
    const busy = st.mode === 'think' || st.mode === 'talk' || st.mode === 'listen' || !!st.act;
    const spinRate = st.mode === 'think' ? 2.8 : busy ? 1.35 : 0.5;
    st.holoSpin = (st.holoSpin ?? 0) + spinRate * dt;
    const spin = st.holoSpin;

    // Smooth movement velocity for eye-tracking gaze & aerodynamic banking tilt
    if (prevHead) {
      const dxm = bx - prevHead.x;
      const dym = by - prevHead.y;
      const jump = Math.hypot(dxm, dym);
      if (jump < 260) {
        const gain = 1 - Math.exp(-dt / 0.066);
        const step = 1 / Math.max(0.25, dt * 60);
        smoothVx = follow(smoothVx, dxm * step, gain);
        smoothVy = follow(smoothVy, dym * step, gain);
      } else {
        smoothVx = 0;
        smoothVy = 0;
      }
    }
    prevHead = { x: bx, y: by };

    // Update smooth plasma velocity trail
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(bx - last.x, by - last.y) > 1.5) {
      trail.push({ x: bx, y: by });
      if (trail.length > MAX_TRAIL) trail.shift();
    } else if (trail.length > 1) {
      trail.shift();
    }

    ctx.save();
    ctx.imageSmoothingEnabled = true;

    // 1. Dual-layer tapered plasma trail behind moving JARVIS head
    if (trail.length > 2) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 1; i < trail.length; i++) {
        const u = i / trail.length;
        ctx.strokeStyle = pal.main;
        ctx.globalAlpha = u * u * 0.34;
        ctx.lineWidth = 1.2 + u * 4.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();

        ctx.strokeStyle = pal.bright;
        ctx.globalAlpha = u * u * 0.45;
        ctx.lineWidth = 0.5 + u * 1.4;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    const bob = Math.sin(t * 2.8) * (busy ? 0.8 : 1.5);
    const tilt = clamp(smoothVx * 0.018, -0.22, 0.22);
    const scale = 1 + Math.max(0, v - 0.19) * 0.1;
    const ringR = 23 * scale;

    ctx.translate(bx, by + bob);

    // 2. Volumetric obsidian + Stark cyan holographic projection aura
    const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, ringR * 1.5);
    aura.addColorStop(0, 'rgba(0, 229, 255, 0.36)');
    aura.addColorStop(0.55, 'rgba(3, 14, 26, 0.62)');
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, ringR * 1.5, 0, TAU);
    ctx.fill();

    // 3. Counter-rotating holographic Stark halo rings & micro ticks
    drawSegmentedRing(ctx, ringR, 4, 0.38, spin, 1.55, pal.main, 0.85);
    drawSegmentedRing(ctx, ringR * 0.82, 3, 0.68, -spin * 1.45, 1.15, pal.accent, busy ? 0.92 : 0.48);
    drawTicks(ctx, ringR * 1.06, ringR * 1.14, 16, -spin * 0.35, 0.85, pal.bright, 0.48);

    // 4. Sculpted Animated Holographic JARVIS / Iron Man Head Silhouette
    ctx.save();
    ctx.rotate(tilt);
    ctx.scale(scale, scale);

    // Helmet outer contour (faceted Stark Mark faceplate)
    const drawHelmetPath = () => {
      ctx.beginPath();
      ctx.moveTo(0, -16.5);      // top crown center
      ctx.lineTo(9.5, -13.5);    // upper right brow bevel
      ctx.lineTo(13.2, -5.5);    // right temple
      ctx.lineTo(12.2, 4.2);     // right cheekbone
      ctx.lineTo(7.4, 13.0);     // right jawline
      ctx.lineTo(3.2, 16.0);     // right chin corner
      ctx.lineTo(-3.2, 16.0);    // left chin corner
      ctx.lineTo(-7.4, 13.0);    // left jawline
      ctx.lineTo(-12.2, 4.2);    // left cheekbone
      ctx.lineTo(-13.2, -5.5);   // left temple
      ctx.lineTo(-9.5, -13.5);   // upper left brow bevel
      ctx.closePath();
    };

    // Translucent holographic glass fill for contrast on light and dark wallpapers
    const shell = ctx.createRadialGradient(0, -4, 1, 0, 2, 19);
    shell.addColorStop(0, 'rgba(12, 54, 82, 0.86)');
    shell.addColorStop(0.65, 'rgba(4, 18, 34, 0.90)');
    shell.addColorStop(1, 'rgba(0, 210, 255, 0.32)');
    drawHelmetPath();
    ctx.fillStyle = shell;
    ctx.fill();

    // Glowing holographic helmet rim
    ctx.strokeStyle = pal.main;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.95;
    drawHelmetPath();
    ctx.stroke();

    // Inner forehead crest & faceted faceplate seam lines
    ctx.strokeStyle = pal.bright;
    ctx.lineWidth = 0.95;
    ctx.globalAlpha = 0.62;
    ctx.beginPath();
    ctx.moveTo(-4.8, -14.8);
    ctx.lineTo(-3.4, -7.2);
    ctx.lineTo(3.4, -7.2);
    ctx.lineTo(4.8, -14.8);
    // Cheekplate seams
    ctx.moveTo(-12.4, -2.5);
    ctx.lineTo(-7.8, 3.2);
    ctx.lineTo(-6.2, 11.2);
    ctx.moveTo(12.4, -2.5);
    ctx.lineTo(7.8, 3.2);
    ctx.lineTo(6.2, 11.2);
    ctx.stroke();

    // Tactical amber cheek-vent accents (glow hot when thinking or acting)
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = busy ? 0.92 : 0.46;
    ctx.beginPath();
    ctx.moveTo(-10.8, 1.8);
    ctx.lineTo(-8.4, 5.4);
    ctx.moveTo(10.8, 1.8);
    ctx.lineTo(8.4, 5.4);
    ctx.stroke();

    // 5. Dual Glowing Optical Visor Eyes (track cursor movement + blink + flare)
    const eyeOpen = clamp(st.open ?? 1, 0.14, 1);
    const gazeX = clamp(smoothVx * 0.14 + (st.look?.[0] || 0) * 1.4, -1.9, 1.9);
    const gazeY = clamp(smoothVy * 0.1 + (st.look?.[1] || 0) * 1.0, -1.2, 1.2);
    const slant = st.mode === 'think' ? 1.4 : st.act === 'upset' ? 1.9 : 0.8;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1, 1]) {
      const ex = side * 5.2 + gazeX;
      const ey = -2.2 + gazeY;
      // Soft ocular bloom
      const eg = ctx.createRadialGradient(ex, ey, 0.4, ex, ey, 5.6);
      eg.addColorStop(0, '#ffffff');
      eg.addColorStop(0.45, pal.main);
      eg.addColorStop(1, 'rgba(0, 229, 255, 0)');
      ctx.globalAlpha = 0.72 + v * 0.25;
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex, ey, 5.6, 0, TAU);
      ctx.fill();

      // Razor-sharp angular Stark visor eye slit
      const h = 1.85 * eyeOpen;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      ctx.moveTo(ex - side * 3.4, ey - h + slant * 0.4);
      ctx.lineTo(ex + side * 3.1, ey - h - slant * 0.4);
      ctx.lineTo(ex + side * 2.5, ey + h - slant * 0.25);
      ctx.lineTo(ex - side * 2.9, ey + h + slant * 0.25);
      ctx.closePath();
      ctx.fill();
    }

    // 6. Voice-Reactive Holographic Jaw / Acoustic Core Equalizer
    const bars = 5;
    for (let i = 0; i < bars; i++) {
      const off = (i - 2) * 2.3;
      const wave = 0.35 + 0.65 * Math.abs(Math.sin(t * (st.mode === 'talk' ? 16 : 6) + i * 1.15));
      const bh = 1.1 + v * 3.8 * wave * (1 - Math.abs(i - 2) * 0.18);
      ctx.strokeStyle = i === 2 ? '#ffffff' : pal.main;
      ctx.globalAlpha = 0.45 + v * 0.52;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(off, 8.6 - bh * 0.5);
      ctx.lineTo(off, 8.6 + bh * 0.5);
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore(); // end helmet tilt/scale

    // 7. Crisp directional targeting laser pip toward click hotspot (hx, hy)
    const dx = hx - bx, dy = hy - (by + bob);
    const dist = Math.hypot(dx, dy);
    if (dist > 5) {
      const ux = dx / dist, uy = dy / dist;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ux * (ringR + 1.5), uy * (ringR + 1.5));
      ctx.lineTo(ux * Math.min(dist, ringR + 11), uy * Math.min(dist, ringR + 11));
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 4.6;
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.7;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  // Build #9 Track F: Stark HUD v4 Lock-On Reticle (mixed-DPI target brackets + Sacred Rule 4 label redaction)
  let reticle = null; // { x, y, w, h, label, state, age, dur }
  const SENSITIVE_LABEL_RE = /\b(?:password|passwd|otp|cvv|cvc|pin|secret|token|commbank|netbank|mygov|bitwarden|1password)\b|\b\d{6}\b/i;

  function drawReticle(ctx, dt) {
    if (!reticle) return;
    reticle.age += dt;
    if (reticle.age >= reticle.dur) { reticle = null; return; }
    const u = clamp(reticle.age / reticle.dur, 0, 1);
    const a = Math.min(1, u / 0.15, (1 - u) / 0.22);
    const fade = a * a * (3 - 2 * a);
    const expand = (1 - Math.min(1, reticle.age / 0.18)) ** 3 * 10;
    const x = reticle.x - expand, y = reticle.y - expand;
    const w = reticle.w + expand * 2, h = reticle.h + expand * 2;
    const col = reticle.state === 'ok' ? '#38ef7d' : reticle.state === 'err' ? '#ff5c5c' : reticle.state === 'lock' ? '#00e5ff' : '#ffb84d';
    const tk = clamp(Math.min(w, h) * 0.28, 7, 16);
    ctx.save();
    ctx.globalAlpha = fade * 0.92;
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + tk); ctx.lineTo(x, y); ctx.lineTo(x + tk, y);
    ctx.moveTo(x + w - tk, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + tk);
    ctx.moveTo(x, y + h - tk); ctx.lineTo(x, y + h); ctx.lineTo(x + tk, y + h);
    ctx.moveTo(x + w - tk, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - tk);
    ctx.stroke();
    if (reticle.label) {
      ctx.font = '600 10px "Martian Mono", ui-monospace, monospace';
      const tw = ctx.measureText(reticle.label).width;
      const lx = clamp(x, 2, (window.innerWidth || Infinity) - tw - 12);
      const ly = Math.max(16, y - 6);
      ctx.fillStyle = 'rgba(5, 16, 24, 0.86)';
      ctx.fillRect(lx, ly - 12, tw + 10, 15);
      ctx.fillStyle = col;
      ctx.fillText(reticle.label, lx + 5, ly - 1);
    }
    ctx.restore();
  }

  R.jarvisHolo = {
    get passive() {
      return !!lastState && !lastState.act && !['talk', 'think', 'listen'].includes(lastState.mode)
        && lastState.voice == null && level < 0.22 && trail.length < 2 && !ripples.length && !reticle;
    },
    drawOverlay(ctx, dt = 0.016) {
      drawRipples(ctx, dt);
      drawReticle(ctx, dt);
    },
    draw(ctx, opts) {
      const { bx, by, R: rad, form, hx, hy, st, skipOverlay } = opts;
      const dt = st?.dt || 0.016;
      if (!skipOverlay) {
        drawRipples(ctx, dt);
        drawReticle(ctx, dt);
      }
      if (form === 'cursor') {
        drawCursorHead(ctx, bx, by, hx ?? bx - 16, hy ?? by - 16, st);
      } else {
        if (prevHead) { prevHead = null; trail.length = 0; smoothVx = smoothVy = 0; }
        drawSphere(ctx, bx, by, rad, st);
      }
    },
    setReticle(x, y, w = 28, h = 28, label = '', state = 'lock') {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const cleanLabel = label && !SENSITIVE_LABEL_RE.test(label) ? String(label).slice(0, 32) : '';
      const rw = Math.max(18, Number(w) || 28);
      const rh = Math.max(18, Number(h) || 28);
      reticle = { x: x - rw / 2, y: y - rh / 2, w: rw, h: rh, label: cleanLabel, state, age: 0, dur: 1.15 };
    },
    triggerClickRipple(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      ripples.push({ x, y, age: 0, dur: 0.55 });
      if (ripples.length > 6) ripples.shift();
    },
    bounds(bx, by, rad, form) {
      const pad = form === 'cursor' ? 66 : Math.ceil(rad * 2.1 + 32);
      let x0 = bx - pad, y0 = by - pad, x1 = bx + pad, y1 = by + pad;
      if (form === 'cursor') {
        for (let i = 0; i < trail.length; i++) {
          const p = trail[i];
          if (p.x - 18 < x0) x0 = p.x - 18;
          if (p.y - 18 < y0) y0 = p.y - 18;
          if (p.x + 18 > x1) x1 = p.x + 18;
          if (p.y + 18 > y1) y1 = p.y + 18;
        }
      }
      for (let i = 0; i < ripples.length; i++) {
        const rp = ripples[i];
        if (rp.x - 56 < x0) x0 = rp.x - 56;
        if (rp.y - 56 < y0) y0 = rp.y - 56;
        if (rp.x + 56 > x1) x1 = rp.x + 56;
        if (rp.y + 56 > y1) y1 = rp.y + 56;
      }
      if (reticle) {
        x0 = Math.min(x0, reticle.x - (reticle.label ? 380 : 16));
        y0 = Math.min(y0, reticle.y - 26);
        x1 = Math.max(x1, reticle.x + reticle.w + (reticle.label ? 380 : 16));
        y1 = Math.max(y1, reticle.y + reticle.h + 16);
      }
      return [x0, y0, x1, y1];
    },
    clearTrail() {
      trail.length = ripples.length = 0;
      lastState = lastTime = null;
      level = 0; bands.fill(0);
      prevHead = null;
      smoothVx = 0;
      smoothVy = 0;
      reticle = null;
    },
  };
})();
