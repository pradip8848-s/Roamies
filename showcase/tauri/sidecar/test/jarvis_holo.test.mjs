// Tests for High-DPI JARVIS Holographic Optical Renderer (jarvis-holo.js) & Workplace HUD syntax.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const holoPath = path.join(root, 'showcase/roamies/jarvis-holo.js');
const hudJsPath = path.join(root, 'showcase/hud/workplace.js');

// Verify workplace.js parses cleanly as valid JavaScript
new vm.Script(fs.readFileSync(hudJsPath, 'utf8'), { filename: 'workplace.js' });

// Run jarvis-holo.js in an isolated VM context with a mock Canvas2D context
const sandbox = { window: {}, Math, Array, Number, Object };
vm.runInNewContext(fs.readFileSync(holoPath, 'utf8'), sandbox, { filename: 'jarvis-holo.js' });
const holo = sandbox.window.Roamie?.jarvisHolo;
assert.ok(holo && typeof holo.draw === 'function' && typeof holo.bounds === 'function', 'jarvisHolo API must exist');

function makeMockCtx() {
  const ops = { arc: 0, stroke: 0, fill: 0, lineTo: 0 };
  const grad = { addColorStop() {} };
  return {
    ops,
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() { ops.lineTo++; },
    arc() { ops.arc++; },
    stroke() { ops.stroke++; },
    fill() { ops.fill++; },
    createRadialGradient() { return grad; },
  };
}

// 1. Floating 3D geodesic sphere draws anti-aliased rings, rays, nodes, and plasma core across modes
for (const mode of [null, 'listen', 'think', 'talk']) {
  const ctx = makeMockCtx();
  holo.draw(ctx, { bx: 300, by: 240, R: 32, form: 'default', hx: 280, hy: 220, st: { t: 1.5, dt: 0.016, mode, voice: 0.6, open: 1, look: [0.2, -0.1] } });
  assert.ok(ctx.ops.arc > 30, `expected >30 arcs in ${mode ?? 'idle'} sphere mode`);
  assert.ok(ctx.ops.stroke > 20, `expected >20 strokes in ${mode ?? 'idle'} sphere mode`);
  assert.ok(ctx.ops.fill > 20, `expected >20 fills in ${mode ?? 'idle'} sphere mode`);
}

// 2. Cursor-pet reticle updates velocity trail, expands bounds() to cover fast swipes, and clears cleanly
holo.clearTrail();
const ctx = makeMockCtx();
holo.draw(ctx, { bx: 100, by: 100, R: 16, form: 'cursor', hx: 84, hy: 84, st: { t: 2.0, dt: 0.016, mode: null } });
holo.draw(ctx, { bx: 340, by: 220, R: 16, form: 'cursor', hx: 324, hy: 204, st: { t: 2.02, dt: 0.016, mode: 'think' } });
assert.ok(ctx.ops.arc > 8 && ctx.ops.stroke > 6, 'cursor reticle should render rings and targeting brackets');

const [x0, y0, x1, y1] = holo.bounds(340, 220, 16, 'cursor');
assert.ok(x0 <= 100 && y0 <= 100, 'cursor bounds must encompass older trail points so fast swipes leave no ghost pixels');
assert.ok(x1 >= 390 && y1 >= 270, 'cursor bounds must include reticle margin');

holo.clearTrail();
const [cx0, cy0] = holo.bounds(340, 220, 16, 'cursor');
assert.ok(cx0 > 250 && cy0 > 140, 'clearTrail() must reset trail bounds on monitor switch');

// 3. Visible click shockwave ripple renders, expands bounds, and expires cleanly after ~0.55s
assert.equal(typeof holo.triggerClickRipple, 'function', 'triggerClickRipple must be exposed');
holo.triggerClickRipple(780, 510);
const [rx0, ry0, rx1, ry1] = holo.bounds(340, 220, 16, 'cursor');
assert.ok(rx1 >= 830 && ry1 >= 560, 'bounds must expand to include active click ripple');
const rCtx = makeMockCtx();
for (let i = 0; i < 40; i++) {
  holo.draw(rCtx, { bx: 340, by: 220, R: 16, form: 'cursor', hx: 324, hy: 204, st: { t: 2.1 + i * 0.02, dt: 0.02, mode: 'think' } });
}
const [, , afterX1, afterY1] = holo.bounds(340, 220, 16, 'cursor');
assert.ok(afterX1 < 500 && afterY1 < 400, 'expired click ripple must clear from bounds');

console.log('jarvis holo renderer tests: passed');
