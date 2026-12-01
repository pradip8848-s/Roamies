// High-DPI Iron Man JARVIS Holographic Optical Renderer (replaces chunky LED pixel matrix for look === 'jarvis').
// Renders razor-sharp anti-aliased Stark-tech concentric optical rings, 3D geodesic neural core,
// live voice-reactive radial spectrum, and a smooth multi-monitor holographic targeting reticle cursor-pet.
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

  // Smoothed velocity trail for the holographic cursor-pet
  const trail = [];
  const MAX_TRAIL = 14;

  function voiceLevel(st) {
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
    const bars = 48;
    ctx.strokeStyle = pal.main;
    ctx.lineWidth = Math.max(1.1, r * 0.032);
    ctx.lineCap = 'round';
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * TAU + spin * 0.25;
      const wave = 0.5 + 0.5 * Math.sin(i * 0.9 + t * (st.mode === 'talk' ? 13 : 5)) * Math.cos(i * 0.45 - t * 3.7);
      const len = r * (0.06 + v * 0.32 * wave);
      const r0 = r * 1.04;
      const r1 = r0 + len;
      ctx.globalAlpha = 0.28 + 0.62 * wave * (0.4 + 0.6 * v);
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

    // 6. Central Arc-Reactor plasma core + iris blink
    const open = clamp(st.open ?? 1, 0.08, 1);
    const coreR = r * (sleepy ? 0.14 : 0.24 + v * 0.08);
    const hx = (st.look?.[0] || 0) * r * 0.14;
    const hy = (st.look?.[1] || 0) * r * 0.11;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.scale(1, open);
    ctx.globalCompositeOperation = 'lighter';
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.9);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.32, pal.bright);
    core.addColorStop(0.68, pal.main);
    core.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 1.9, 0, TAU);
    ctx.fill();

    // Inner precision Stark aperture ring
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 0.72, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // 7. Thinking orbital scanner beam
    if (st.mode === 'think') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sweep = t * 3.6;
      const grad = ctx.createConicGradient ? null : null;
      void grad;
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.shadowColor = pal.accent;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.12, sweep, sweep + 1.05);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawCursorReticle(ctx, bx, by, hx, hy, st) {
    const t = st.t || 0;
    const v = voiceLevel(st);
    const pal = paletteFor(st);
    const busy = st.mode === 'think' || st.mode === 'talk' || st.mode === 'listen' || !!st.act;
    const spinRate = st.mode === 'think' ? 2.6 : busy ? 1.2 : 0.45;
    st.holoSpin = (st.holoSpin ?? 0) + spinRate * (st.dt || 0.016);
    const spin = st.holoSpin;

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

    // 1. Sleek tapered energy trail behind moving cursor-pet
    if (trail.length > 2) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 1; i < trail.length; i++) {
        const u = i / trail.length;
        ctx.strokeStyle = pal.main;
        ctx.globalAlpha = u * u * 0.36;
        ctx.lineWidth = 0.8 + u * 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.translate(bx, by);

    // 2. Subtle dark contrast disc + volumetric cyan glow
    const r = 17 + (st.mode === 'talk' || st.mode === 'listen' ? v * 4.5 : 0);
    const bg = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.45);
    bg.addColorStop(0, 'rgba(0, 229, 255, 0.28)');
    bg.addColorStop(0.55, 'rgba(3, 14, 24, 0.58)');
    bg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.45, 0, TAU);
    ctx.fill();

    // 3. Dual counter-rotating Stark optical reticle rings
    drawSegmentedRing(ctx, r, 4, 0.36, spin, 1.7, pal.main, 0.92);
    drawSegmentedRing(ctx, r * 0.68, 3, 0.62, -spin * 1.4, 1.15, pal.accent, busy ? 0.9 : 0.48);
    drawTicks(ctx, r * 0.84, r * 0.94, 16, -spin * 0.3, 0.85, pal.bright, 0.5);

    // 4. Four diagonal lock-on targeting brackets (tighten when busy/acting)
    const lock = busy ? r + 2.5 : r + 5.5;
    ctx.save();
    ctx.strokeStyle = pal.bright;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.88;
    for (let q = 0; q < 4; q++) {
      const a = q * (TAU / 4) + TAU / 8;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(lock, -3);
      ctx.lineTo(lock + 3.5, 0);
      ctx.lineTo(lock, 3);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 5. Glowing center plasma aperture
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 6.5);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.45, pal.main);
    core.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 6. Crisp directional laser pip toward click hotspot (hx, hy)
    const dx = hx - bx, dy = hy - by;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) {
      const ux = dx / dist, uy = dy / dist;
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.shadowColor = pal.accent;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(ux * (r + 1), uy * (r + 1));
      ctx.lineTo(ux * Math.min(dist, r + 10), uy * Math.min(dist, r + 10));
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  R.jarvisHolo = {
    draw(ctx, opts) {
      const { bx, by, R: rad, form, hx, hy, st } = opts;
      if (form === 'cursor') {
        drawCursorReticle(ctx, bx, by, hx ?? bx - 14, hy ?? by - 14, st);
      } else {
        drawSphere(ctx, bx, by, rad, st);
      }
    },
    bounds(bx, by, rad, form) {
      const pad = form === 'cursor' ? 56 : Math.ceil(rad * 2.1 + 32);
      let x0 = bx - pad, y0 = by - pad, x1 = bx + pad, y1 = by + pad;
      if (form === 'cursor') {
        for (let i = 0; i < trail.length; i++) {
          const p = trail[i];
          if (p.x - 16 < x0) x0 = p.x - 16;
          if (p.y - 16 < y0) y0 = p.y - 16;
          if (p.x + 16 > x1) x1 = p.x + 16;
          if (p.y + 16 > y1) y1 = p.y + 16;
        }
      }
      return [x0, y0, x1, y1];
    },
    clearTrail() {
      trail.length = 0;
    },
  };
})();
