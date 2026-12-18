// Build 12 seam tests. Exercise production handlers without booting the IPC loop or native helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { classifySensitivity, createJarvisRouter, HYBRID_MODES, LOCAL_RAM_FLOOR_MB, PRIVATE_RAM_WARNING } from '../jarvis_router.mjs';
import { createVoiceTurnFsm, VOICE_STATES } from '../jarvis_voice_fsm.mjs';
import { isScreenInspection, selectTurnTools } from '../tools.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../sidekick.mjs');
const noop = () => {};
function handler(name) {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, name);
  return source.slice(start, end + 2);
}

// An online engine, a cloud-first preference, ZDR credentials and paid backups must not
// override the private RAM floor. No provider keys or network requests are needed.
{
  let free = LOCAL_RAM_FLOOR_MB - 1, keys = 0, calls = 0;
  const router = createJarvisRouter({
    getFreeRamMb: () => free, getKey: async () => { keys++; return 'fixture'; },
    getActiveLocalEngine: () => ({ online: true, id: 'ollama', models: ['small:1b'], apiBase: 'http://127.0.0.1:11434/v1' }),
    allowZdrCloudForSensitive: () => true, fetchImpl: async () => { calls++; },
  });
  for (const hybridMode of HYBRID_MODES) {
    for (const input of [{ sensitive: true }, { sessionLatch: true }, { text: 'My payroll' }, { text: 'OTP 123456' }]) {
      const plan = await router.selectCandidates({ ...input, hybridMode, paidBurstHops: [{ provider: 'openai', model: 'fixture' }] });
      assert.equal(plan.ok, false);
      assert.deepEqual(plan.eligible, []);
      assert.match(plan.error, /Privacy Guard.*2\.2 GB/);
    }
  }
  const vision = await router.visionInspect({ sensitive: true, imageBase64: 'fixture' });
  assert.equal(vision.text, PRIVATE_RAM_WARNING);
  free = 4096;
  const safe = await router.selectCandidates({ text: 'my payroll', hybridMode: 'cloud_first' });
  assert.deepEqual(safe.eligible.map(h => h.provider), ['local']);
  assert.equal(keys, 0);
  assert.equal(calls, 0);
  assert.ok((await router.selectCandidates({ text: 'hello' })).eligible.some(h => h.provider === 'groq'));

  const ctx = { intro: false, sessionPrivacyLatch: false, classifySensitivity, lowLocalMemory: () => true,
    PRIVATE_RAM_WARNING, desk: { started: noop }, endLive: noop, say: text => text };
  const prompt = runInNewContext('async ' + handler('prompt') + '; prompt', ctx);
  assert.equal(await prompt('My payroll'), PRIVATE_RAM_WARNING);
  assert.equal(await prompt('summarize it'), PRIVATE_RAM_WARNING);
  assert.equal(ctx.sessionPrivacyLatch, true);
}
console.log('Build 12 private RAM guard and local-only routing: passed');

// Rebuild the menu across focus and capability changes in the same session.
{
  const tools = ['read_window', 'edge_read_page', 'edge_screenshot', 'take_screenshot', 'see_photo', 'open', 'run_command'].map(name => ({ name }));
  const ctx = { resumed: null, voiceKeysLoaded: null, refreshAuth: noop, ensureModel: () => true,
    config: { provider: 'fixture', model: 'fixture' }, sessionPrivacyLatch: false, session: { id: 1 },
    tools, selectTurnTools, HANDS_OK: true, process: { platform: 'win32' }, frontWithin: p => p,
    hands: async (...args) => { assert.deepEqual(args, ['locate', 'front']); return { window: ctx.front }; },
    seesImages: () => ctx.vision, toolSession: null, turnTools: [], agent: null, agentStale: false, agentRoute: 'api',
    claudeCodeRoute: async () => null, credsFor: async () => ({}),
    buildChat: (cc, menu, search, readers) => { ctx.agent = (readers || menu).map(t => t.name); } };
  const ready = runInNewContext('async ' + handler('readyAgent') + '; readyAgent', ctx);
  for (const words of ["what's on my screen", 'explain this error', 'read this window']) {
    ctx.turnWords = words;
    assert.ok(isScreenInspection(words));
    for (const lite of [false, true]) for (const edge of [true, false]) for (const vision of [true, false]) {
      ctx.config.lite = lite;
      ctx.front = { exe: edge ? 'msedge.exe' : 'editor.exe' };
      ctx.vision = vision;
      assert.equal(await ready(true), null);
      assert.ok(ctx.agent.includes('read_window'));
      assert.equal(ctx.agent.includes('edge_read_page'), edge);
      assert.equal(ctx.agent.includes('take_screenshot'), vision && !lite);
    }
  }
  assert.ok(!selectTurnTools(tools, 'take a screenshot').some(t => t.name === 'take_screenshot'));
  assert.ok(!selectTurnTools(tools, 'read Edge tabs, write a file and schedule a job', { images: false })
    .some(t => /screenshot|see_photo/.test(t.name)));
}
console.log('Build 12 foreground tool filtering and vision gating: passed');

// Native wake interrupts once. An empty take may reach idle before the interrupted stream exits.
{
  const events = [], voiceFsm = createVoiceTurnFsm();
  const ctx = { voiceFsm, VOICE_STATES, config: { bargeInMode: 'wake', wakeWord: true }, WAKE_OK: true,
    process: { platform: 'win32' }, clearTimeout, setTimeout, send: m => events.push(m), ui: noop,
    busy: true, voiceBusy: false, sttInFlight: false, quiet: false, controller: new AbortController(),
    paidPlaybackId: null, wakeHeld: true, wakeHoldTimer: null, speechSeq: 4, activeWebAudioId: 'old', sapiSpeaking: true,
    pendingAutoListen: {}, autoTurn: 1, saidPending: true, saidCap: null, drawInFlight: true,
    jarvisTts: { stop: () => events.push('sapi'), isSpeaking: () => true, markWebAudioEnded: noop },
    speech: { stop: () => events.push('paid') }, ink: { stop: () => events.push('ink') },
    logLine: noop, sendHud: noop, live: {}, stir: noop, warmUp: noop, VOICE_ON: () => false, snap: null };
  const functions = ['effectiveBargeMode', 'holdWake', 'stopSapi', 'onVoice', 'onSpeechEnded'].map(handler).join('\n');
  const interrupt = source.split('\n').find(line => line.startsWith('function interruptQuietly('));
  const dispatch = runInNewContext(functions + '\n' + interrupt + '\nonVoice', ctx);
  try {
    voiceFsm.transition(VOICE_STATES.SPEAK, { newTurn: true, rid: 'old' });
    dispatch({ type: 'voice_barge_in', trigger: 'voice' });
    assert.equal(voiceFsm.speaking, true);
    assert.equal(events.length, 0);
    dispatch({ type: 'voice_barge_in', trigger: 'wake' });
    const capture = voiceFsm.turnId;
    dispatch({ type: 'voice_state', state: 'listening', mode: 'barge_in' });
    assert.equal(voiceFsm.turnId, capture);
    assert.equal(voiceFsm.state, VOICE_STATES.CAPTURE);
    assert.ok(ctx.controller.signal.aborted);
    assert.deepEqual(events.map(e => e.type || e), ['wake_hold', 'paid', 'ink', 'sapi', 'speaking']);
    assert.equal(events[0].on, false);
    assert.equal(events.at(-1).on, false);
    for (const key of ['sapiSpeaking', 'wakeHeld', 'saidPending', 'drawInFlight']) assert.equal(ctx[key], false);
    for (const key of ['activeWebAudioId', 'pendingAutoListen', 'autoTurn']) assert.equal(ctx[key], null);
    ctx.onSpeechEnded('old');
    assert.equal(voiceFsm.state, VOICE_STATES.CAPTURE);
    dispatch({ type: 'voice_state', state: 'idle' });
    assert.equal(voiceFsm.state, VOICE_STATES.WAKE);
  } finally { voiceFsm.dispose(); }
}

// Real host, orb and pen, with a virtual display clock and no device or desktop access.
{
  let now = 0, frameId = 0, stopped = 0, working = true;
  const frames = new Map(), canvases = [];
  const element = tag => {
    const el = { style: {}, classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop,
      addEventListener: noop, setAttribute: noop, querySelector: () => element(), remove: noop,
      getContext: () => new Proxy({}, { get: () => noop }) };
    if (tag === 'canvas') canvases.push(el);
    return el;
  };
  const agent = { setAuto: noop, hide: noop, working: on => { working = on; }, listen: () => ({ close: noop }) };
  const Roamie = { tiles: [{ creature: { agent } }], voiceOut: { stop: () => stopped++ } };
  const ctx = { Roamie, __TAURI__: { core: { invoke: async () => true } }, navigator: { platform: 'Win32' },
    document: { createElement: element, body: element(), addEventListener: noop, hidden: false },
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1.5, performance: { now: () => now },
    addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }),
    setInterval: noop, clearInterval: noop, setTimeout: noop, clearTimeout: noop,
    requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame: id => frames.delete(id) };
  ctx.window = ctx;
  for (const name of ['jarvis-holo', 'pen', 'host']) runInNewContext(read('../../../roamies/' + name + '.js'), ctx);
  const tick = () => { now += 17; const batch = [...frames.values()]; frames.clear(); for (const fn of batch) fn(now); };
  const voice = msg => ctx.__roamieHost({ kind: 'voice', ...msg });
  Roamie.jarvisHolo.triggerClickRipple(700, 500);
  Roamie.jarvisHolo.setReticle(800, 500);
  voice({ type: 'ink', ev: 'start', x: 10, y: 10 });
  tick();
  const canvas = canvases.find(c => c.width === 1920);
  assert.ok(canvas);
  ctx.__roamieHost({ kind: 'voice_state', seq: 3, speaking: true });
  voice({ type: 'barge_in', trigger: 'wake' });
  voice({ type: 'state', state: 'listening', mode: 'barge_in' });
  voice({ type: 'state', state: 'idle' });
  for (let n = 0; n < 40; n++) tick();
  assert.equal(working, false);
  assert.equal(stopped, 1);
  assert.ok(Roamie.jarvisHolo.bounds(100, 100, 16, 'cursor')[2] < 200);
  assert.equal(frames.size, 0);
  assert.equal(canvas.width, 0);
  assert.equal(canvas.height, 0);
}
console.log('Build 12 wake-only interruption, capture, idle overlay and pen release: passed');
