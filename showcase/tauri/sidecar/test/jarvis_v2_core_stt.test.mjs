// Comprehensive unit tests for Pradip JARVIS v2 Optimization & Future Backbone:
// - jarvis_core.mjs (Event Bus, Performance/Token Tracker, Unified Approval Queue)
// - jarvis_stt.mjs (Groq Whisper Large v3 Turbo, OpenAI gpt-transcribe, Deepgram Nova-3, fallback & temp WAV cleanup)
// - jarvis_sapi.mjs v2 (Persistent warm PowerShell worker, sentence splitter, streaming speech)
// - jarvis_telemetry.mjs v2 (Zero-spawn fast Node sampling, throttled slow WMI, single NVIDIA probe)
// - jarvis_fastpath.mjs v2 (Expanded quick opens, YouTube/Google search, zero-token sysinfo)
// - tools.mjs (No-terminal website/login guard) & jarvis_browser_tools.mjs (visible cursor glide hook)
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJarvisCore } from '../jarvis_core.mjs';
import { createCloudStt, stripLeadingWake, STT_PROVIDERS } from '../jarvis_stt.mjs';
import { createWindowsSapiSpeaker, extractCompleteSentences } from '../jarvis_sapi.mjs';
import { createTelemetryCollector } from '../jarvis_telemetry.mjs';
import { matchFastCommand } from '../jarvis_fastpath.mjs';
import { createTools } from '../tools.mjs';
import { createEdgeBrowserTools } from '../jarvis_browser_tools.mjs';
import { runInNewContext } from 'node:vm';

// Exercise the real event handler without starting sidekick's IPC loop or touching user data.
{
  const source = await fs.readFile(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  const mode = source.match(/function effectiveBargeMode\(config\) \{[^]*?\n\}/)[0];
  const handler = source.match(/  if \(m.type === 'voice_barge_in'\) \{[^]*?\n  \}/)[0];
  const calls = [];
  const config = { bargeInMode: 'wake' };
  const dispatch = runInNewContext(`${mode}\n(m) => { ${handler} }`, {
    config, autoTurn: 42, live: {}, logLine() {}, sendHud() {},
    holdWake: on => calls.push(['hold', on]),
    interruptQuietly: () => calls.push('abort'),
    speech: { stop: () => calls.push('paid') },
    stopSapi: () => calls.push('sapi'),
    VOICE_STATES: { CAPTURE: 'capture' },
    voiceFsm: { transition: (state, opts) => calls.push([state, opts.newTurn]) },
  });
  const barge = trigger => dispatch({ type: 'voice_barge_in', trigger });
  barge('voice');
  barge(undefined);
  delete config.bargeInMode;
  barge('voice');
  assert.deepEqual(calls, []);
  barge('wake');
  assert.deepEqual(calls, [['hold', false], 'abort', 'paid', 'sapi', ['capture', true]]);
  config.bargeInMode = 'voice';
  barge('voice');
  assert.equal(calls.length, 10);
  config.voiceBargeIn = false;
  barge('wake');
  assert.equal(calls.length, 10);
}

// 1. JARVIS Core Backbone (Event Bus + Metrics + Approval Queue)
{
  const core = createJarvisCore();
  const events = [];
  const off = core.on('health', (h) => events.push(h));
  core.setConfig({ sttEngine: 'groq', tokenSaver: true, lowRamVoice: false, visibleCursor: true });
  core.recordStt({ engine: 'groq', ms: 310 });
  core.recordFastPath();
  core.recordTurn({ inTokens: 1800, outTokens: 120, cacheRead: 1400, ms: 920 });

  const snap = core.snapshot();
  assert.equal(snap.sttEngine, 'groq');
  assert.equal(snap.lastSttMs, 310);
  assert.equal(snap.fastPathCount, 1);
  assert.equal(snap.turnCount, 1);
  assert.equal(snap.sessionInTokens, 1800);
  assert.equal(snap.sessionOutTokens, 120);
  assert.equal(snap.sessionCacheRead, 1400);
  assert.equal(snap.lastReplyMs, 920);
  assert.ok(events.length >= 4);
  off();

  // Approval Queue: resolve approve + reject + shutdown safety
  const reqs = [];
  core.on('approval_requested', (a) => reqs.push(a));
  const p1 = core.requestApproval({ title: 'Send Client Quote', summary: '$280 AUD bond clean', channel: 'telegram', timeoutMs: 5000 });
  assert.equal(reqs.length, 1);
  assert.equal(core.listPendingApprovals().length, 1);
  assert.equal(core.resolveApproval(reqs[0].id, true, 'Approved by Pradip'), true);
  const res1 = await p1;
  assert.equal(res1.approved, true);
  assert.equal(res1.note, 'Approved by Pradip');
  assert.equal(core.listPendingApprovals().length, 0);

  const p2 = core.requestApproval({ title: 'Pending on Shutdown', summary: 'test', timeoutMs: 5000 });
  core.dispose();
  const res2 = await p2;
  assert.equal(res2.approved, false);
  assert.equal(res2.reason, 'shutdown');
}

// 2. Multi-Provider Cloud STT (Groq, OpenAI, Deepgram, Wake Strip, Fallback, Temp WAV Cleanup)
{
  assert.equal(stripLeadingWake('Hey Jarvis, open YouTube', 'jarvis'), 'open YouTube');
  assert.equal(stripLeadingWake('Jervis check my battery', 'jarvis'), 'check my battery');
  assert.equal(stripLeadingWake('Hi Charvis, what time is it?', 'jarvis'), 'what time is it?');
  assert.equal(STT_PROVIDERS.groq.model, 'whisper-large-v3-turbo');
  assert.equal(STT_PROVIDERS.openai.model, 'gpt-4o-transcribe');
  assert.equal(STT_PROVIDERS.deepgram.model, 'nova-3');

  const fakeWav = Buffer.alloc(128, 1);
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes('groq.com')) {
      return { ok: true, json: async () => ({ text: 'Hey Jarvis, check my KOI Moodle assignments' }) };
    }
    if (String(url).includes('openai.com')) {
      return { ok: true, json: async () => ({ text: 'Open Google Calendar' }) };
    }
    if (String(url).includes('deepgram.com')) {
      return { ok: true, json: async () => ({ results: { channels: [{ alternatives: [{ transcript: 'Check my Sydney weather' }] }] } }) };
    }
    return { ok: false, status: 500, text: async () => 'boom' };
  };

  let curProvider = 'groq';
  const keys = { groq: 'gsk_test_key', openai: 'sk_test_key', deepgram: 'dg_test_key' };
  const stt = createCloudStt({
    getProvider: () => curProvider,
    getKey: async (id) => keys[id] || null,
    fetchImpl: mockFetch,
  });

  // Groq + woke strip
  const rGroq = await stt.transcribeBuffer(fakeWav, { woke: true, wakeWord: 'jarvis' });
  assert.equal(rGroq.ok, true);
  assert.equal(rGroq.engine, 'groq');
  assert.equal(rGroq.text, 'check my KOI Moodle assignments');

  // OpenAI gpt-transcribe
  curProvider = 'openai';
  const rOai = await stt.transcribeBuffer(fakeWav);
  assert.equal(rOai.ok, true);
  assert.equal(rOai.engine, 'openai');
  assert.equal(rOai.text, 'Open Google Calendar');

  // Deepgram Nova-3
  curProvider = 'deepgram';
  const rDg = await stt.transcribeBuffer(fakeWav);
  assert.equal(rDg.ok, true);
  assert.equal(rDg.engine, 'deepgram');
  assert.equal(rDg.text, 'Check my Sydney weather');

  // transcribeFile reads WAV, uses cloud STT, and ALWAYS deletes temp WAV
  curProvider = 'groq';
  const tmpWav = path.join(os.tmpdir(), `jarvis-stt-test-${Date.now()}.wav`);
  await fs.writeFile(tmpWav, fakeWav);
  const rf = await stt.transcribeFile(tmpWav, { fallbackText: 'local fallback', woke: true });
  assert.equal(rf.engine, 'groq');
  assert.equal(rf.fallback, false);
  assert.equal(rf.text, 'check my KOI Moodle assignments');
  await assert.rejects(fs.access(tmpWav), 'temp WAV file must be deleted after transcription');

  // Missing key falls back cleanly to local Parakeet transcript & still deletes temp WAV
  delete keys.groq;
  const tmpWav2 = path.join(os.tmpdir(), `jarvis-stt-fallback-${Date.now()}.wav`);
  await fs.writeFile(tmpWav2, fakeWav);
  const rf2 = await stt.transcribeFile(tmpWav2, { fallbackText: 'fallback text works' });
  assert.equal(rf2.engine, 'local');
  assert.equal(rf2.fallback, true);
  assert.equal(rf2.cloudError, 'missing_key');
  assert.equal(rf2.text, 'fallback text works');
  await assert.rejects(fs.access(tmpWav2), 'temp WAV file must be deleted even on fallback');
}

// 3. Persistent Warm SAPI Worker v2 + Sentence Streaming
{
  const split = extractCompleteSentences('Good morning Pradip! Battery is at 92 percent. Checking Edge');
  assert.deepEqual(split.sentences, ['Good morning Pradip!', 'Battery is at 92 percent.']);
  assert.equal(split.rest, 'Checking Edge');

  let spawns = 0;
  const writes = [];
  const makeMockWorker = () => {
    const child = new EventEmitter();
    child.killed = false;
    child.stdout = new EventEmitter();
    child.stdin = {
      destroyed: false,
      write(line) {
        writes.push(line.trim());
        if (line.startsWith('SPEAK:')) {
          const id = line.split(':')[1];
          setImmediate(() => child.stdout.emit('data', Buffer.from(`DONE:${id}\n`)));
        }
      },
    };
    child.kill = () => { child.killed = true; };
    return child;
  };
  let workerInstance = null;
  const sapi = createWindowsSapiSpeaker({
    platform: 'win32',
    spawnImpl: () => {
      spawns++;
      workerInstance = makeMockWorker();
      return workerInstance;
    },
  });

  sapi.warmUp();
  assert.equal(spawns, 1, 'warmUp should spawn single persistent PowerShell SAPI worker');

  let started = 0, ended = 0;
  await new Promise((resolve) => {
    const stream = sapi.createStream({
      onStart: () => { started++; },
      onDone: () => { ended++; resolve(); },
    });
    stream.push('First sentence arrives fast. ');
    stream.push('Second sentence finishes cleanly.');
    stream.end();
  });

  assert.equal(spawns, 1, 'streaming multiple sentences must reuse the single warm worker (zero extra spawns)');
  assert.equal(started, 1);
  assert.equal(ended, 1);
  assert.ok(writes.filter((w) => w.startsWith('SPEAK:')).length === 2);

  sapi.dispose();
  assert.ok(writes.includes('QUIT'));
}

// 4. Throttled Telemetry v2 (Fast Zero-Spawn Node + 15s Slow Windows Cache + Single NVIDIA Probe)
{
  let psCalls = 0;
  let nvCalls = 0;
  const tel = createTelemetryCollector({
    platform: 'win32',
    slowIntervalMs: 15_000,
    runCmdImpl: async (bin) => {
      if (bin === 'nvidia-smi') {
        nvCalls++;
        return '';
      }
      psCalls++;
      return JSON.stringify({ disks: [{ DeviceID: 'C:', Size: 500e9, FreeSpace: 200e9 }], battery: { EstimatedChargeRemaining: 84, BatteryStatus: 2 } });
    },
  });

  const s1 = await tel.sample();
  assert.equal(psCalls, 1, 'first sample populates slow Windows cache');
  assert.equal(nvCalls, 1, 'first sample probes nvidia-smi once');
  assert.equal(s1.battery.percent, 84);

  // Subsequent rapid samples must NOT re-spawn PowerShell or nvidia-smi
  const s2 = await tel.sample();
  const s3 = await tel.sample();
  assert.equal(psCalls, 1, 'rapid polls must reuse 15s slow cache (zero PowerShell spam)');
  assert.equal(nvCalls, 1, 'non-NVIDIA laptop must never re-probe nvidia-smi');
  assert.equal(s2.battery.percent, 84);
  assert.ok(Number.isFinite(s3.ram.percent));

  // Forced slow refresh skips nvidia-smi permanently
  await tel.sample({ forceSlow: true });
  assert.equal(psCalls, 2);
  assert.equal(nvCalls, 1, 'nvidia-smi stays disabled after first probe fails');
}

// 5. Expanded Fast-Path v2 (YouTube/Google Search, Quick Opens, Zero-Token Sysinfo)
{
  const yt = matchFastCommand('search youtube for iron man hud tutorial');
  assert.equal(yt.kind, 'open');
  assert.ok(yt.target.includes('youtube.com/results?search_query=iron%20man%20hud%20tutorial'));

  // Must strip leading "Hey Jarvis" even when wake prefix wasn't stripped upstream
  const ytWake = matchFastCommand('Hey Jarvis, search YouTube for Iron Man HUD');
  assert.equal(ytWake.kind, 'open');
  assert.ok(ytWake.target.includes('youtube.com/results?search_query=iron%20man%20hud'));

  const stopCmd = matchFastCommand('Hey Jarvis, stop');
  assert.deepEqual(stopCmd, { kind: 'stop', reply: 'Stopped.' });

  const g = matchFastCommand('google Sydney weather tomorrow');
  assert.equal(g.kind, 'open');
  assert.ok(g.target.includes('google.com/search?q=sydney%20weather%20tomorrow'));

  const wa = matchFastCommand('open whatsapp');
  assert.equal(wa.kind, 'open');
  assert.equal(wa.target, 'https://web.whatsapp.com');

  const bat = matchFastCommand('check my battery');
  assert.deepEqual(bat, { kind: 'sysinfo', metric: 'battery', reply: 'Checking battery.' });

  const ram = matchFastCommand('what is my ram usage');
  assert.deepEqual(ram, { kind: 'sysinfo', metric: 'ram', reply: 'Checking memory.' });

  const sys = matchFastCommand('system status');
  assert.deepEqual(sys, { kind: 'sysinfo', metric: 'all', reply: 'Checking system status.' });

  // Verify PS 5.1 (.NET 4.8) deadlock-free C# JarvisSapiWorker (zero ReadLineAsync() deadlock!)
  const { buildPersistentSapiWorkerCommand } = await import('../jarvis_sapi.mjs');
  const psScript = Buffer.from(buildPersistentSapiWorkerCommand(), 'base64').toString('utf16le');
  assert.ok(!psScript.includes('.Split(":", 4)'), 'must NOT use .NET Core-only Split(string, int) overload');
  assert.ok(!psScript.includes('ReadLineAsync()'), 'must NOT use deadlocking .NET 4.8 SyncTextReader.ReadLineAsync()');
  assert.ok(psScript.includes('SpeakCompleted') && psScript.includes('SpeakAsync(') && psScript.includes('SpeakAsyncCancelAll()'), 'must use event-driven C# SpeechSynthesizer + SpeakCompleted for 0ms DONE and <15ms STOP');
}

// 6. No-Terminal Website/Login Guard in run_command
{
  const { tools } = createTools({
    allowActions: () => true,
    skipAllow: () => true,
    ui: () => {},
    ask: async () => 'yes',
    openUrl: () => {},
    userName: 'Pradip',
    workdir: os.tmpdir(),
  });
  const runCmd = tools.find((t) => t.name === 'run_command');
  assert.ok(runCmd, 'run_command tool must exist');

  await assert.rejects(
    runCmd.execute({ command: 'start https://mail.google.com/login' }),
    /Do not use terminal\/cmd for websites or logins/i,
  );

  await assert.rejects(
    runCmd.execute({ command: 'curl -X POST https://example.com/signin -d password=123' }),
    /Do not use terminal\/cmd for websites or logins/i,
  );
}

// 7. Edge Visible Cursor Target Hook (locate -> glide -> click)
{
  const events = [];
  const fakeBridge = {
    status: () => ({ connected: true, paused: false }),
    call: async (method, params) => {
      events.push({ method, params });
      if (method === 'act' && params.action === 'locate') {
        return { ok: true, screenCenter: { x: 640, y: 420 } };
      }
      return { ok: true, clicked: 'Submit' };
    },
    notify: () => {},
  };
  const edgeTools = createEdgeBrowserTools({
    edgeBridge: fakeBridge,
    onVisibleTarget: (pos) => events.push({ method: 'glide', pos }),
  });
  const actTool = edgeTools.find((t) => t.name === 'edge_act');
  assert.ok(actTool);

  const res = await actTool.execute({ action: 'click', text: 'Submit' });
  assert.match(res, /Clicked/i);
  assert.equal(events[0].method, 'act');
  assert.equal(events[0].params.action, 'locate');
  assert.equal(events[1].method, 'glide');
  assert.deepEqual(events[1].pos, { x: 640, y: 420, ripple: true, label: 'CLICK: Submit', action: 'click' });
  assert.equal(events[2].method, 'act');
  assert.equal(events[2].params.action, 'click');
}

console.log('jarvis v2 core, stt, sapi, telemetry, fastpath, guards & visible click tests: passed');
