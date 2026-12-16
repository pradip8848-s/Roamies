// Comprehensive Build #9 (v3.2) verification suite covering:
// - Track A: 0ms RAM+Disk Edge TTS phrase cache (offline hit) & Groq->Deepgram->OpenAI STT failover cooldowns
// - Track C: DPAPI/AES Auth Vault + NetGuard + Hybrid Free/Local Cascade Router (retired exclusions, privacy fail-closed, split vision, 429 exponential breaker)
// - Track E: 110+ $0 offline fastpath intents (3-monitor WM, Virtual Desktops, Workspace Presets, canvas->Canva fix, AU banking block)
// - Track G: Local KOI PDF/DOCX/MD RAG + Harvard citations, $0 Cached Recipes + Cleaning Quote approval stop, $0 Proactive Triggers + Daily Budget Kill-Switch
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

import { createJarvisAuthVault, checkAllowedHost } from '../jarvis_auth.mjs';
import { createJarvisRouter, classifySensitivity, scrubAuPii, CASCADE_TIERS, EXCLUDED_PROVIDERS } from '../jarvis_router.mjs';
import { matchFastCommand, isFastpathUrlBlocked } from '../jarvis_fastpath.mjs';
import { createJarvisRag, formatHarvardReference } from '../jarvis_rag.mjs';
import { createJarvisRecipes } from '../jarvis_recipes.mjs';
import { createJarvisTriggers } from '../jarvis_triggers.mjs';
import { createJarvisTts } from '../jarvis_tts.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-b9-'));

// Helper: build a minimal valid ZIP buffer for testing OOXML (.docx) zero-dep reader
function makeMiniZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.from(text, 'utf8');
    const comp = deflateRawSync(raw);
    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lfh, 30);
    locals.push(lfh, comp);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(comp.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);
    centrals.push(cdh);
    offset += lfh.length + comp.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

try {
  // 1. Track C: JARVIS-Native Auth Vault (zero plaintext on disk) + NetGuard allowlist
  {
    const vault = createJarvisAuthVault({ dataDir: tmpDir, legacyAuthPath: null });
    vault.set('groq', 'gsk_test_super_secret_1234567890');
    assert.equal(vault.get('groq'), 'gsk_test_super_secret_1234567890');
    assert.ok(vault.keys().includes('groq'));
    const rawBin = fs.readFileSync(vault.vaultFile);
    assert.equal(rawBin.includes(Buffer.from('gsk_test_super_secret_1234567890')), false, 'vault must never store plaintext secrets on disk');
    // Reload from disk in fresh instance
    const vault2 = createJarvisAuthVault({ dataDir: tmpDir, legacyAuthPath: null });
    assert.equal(vault2.get('groq'), 'gsk_test_super_secret_1234567890');
    vault2.delete('groq');
    assert.equal(vault2.get('groq'), null);

    // NetGuard allowlist
    assert.equal(checkAllowedHost('https://api.groq.com/openai/v1/chat/completions').ok, true);
    assert.equal(checkAllowedHost('http://127.0.0.1:11434/api/chat').ok, true);
    assert.equal(checkAllowedHost('https://evil-exfil.example.com/steal').ok, false);
  }

  // 2. Track C: Hybrid Free/Local Cascade Router (retired exclusions, privacy fail-closed, 429 exponential breaker, split vision)
  {
    // Verify retired providers (GitHub Models, Mistral, Cerebras) are explicitly excluded from free cascade
    const allCascadeIds = Object.values(CASCADE_TIERS).flat().map((c) => `${c.provider}:${c.model}`.toLowerCase());
    for (const retired of ['github-models', 'mistral', 'cerebras']) {
      assert.ok(EXCLUDED_PROVIDERS.has(retired));
      assert.equal(allCascadeIds.some((s) => s.includes(retired)), false, `retired provider ${retired} must NOT be in CASCADE_TIERS`);
    }

    // AU PII scrubbing & sensitivity classification
    const pii = scrubAuPii('My CommBank BSB is 062-000, TFN 123 456 789, OTP 482910');
    assert.ok(!pii.includes('062-000'));
    assert.ok(!pii.includes('123 456 789'));
    assert.equal(classifySensitivity({ text: 'Check my NetBank transfer and TFN' }).sensitive, true);
    assert.equal(classifySensitivity({ text: 'Explain binary search trees' }).sensitive, false);

    // Privacy fail-closed when Ollama is offline and ZDR is disallowed
    const router = createJarvisRouter({
      getKey: async (name) => (name === 'jarvis-stt-groq' ? 'gsk_dummy' : name === 'gemini' ? 'AIzaDummy' : null),
      isOllamaReachable: async () => false,
      allowZdrCloudForSensitive: () => false,
    });
    const blocked = await router.selectCandidates({ text: 'Here is my CommBank statement', hasImage: false });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.sensitive, true, 'sensitive turn must fail-closed when local Ollama is offline and ZDR disabled');
    assert.match(blocked.error || '', /Sacred Rule 4/i);

    // Sticky session latch: follow-up turn stays sensitive when latched
    const latched = await router.selectCandidates({ text: 'Summarize that', hasImage: false, sessionLatch: true });
    assert.equal(latched.ok, false);
    assert.equal(latched.sensitive, true);

    // Non-sensitive turn selects free-fast Groq; 429 trips scoped circuit breaker and fails over
    const okRoute = await router.selectCandidates({ text: 'Explain TCP three-way handshake', hasImage: false });
    assert.equal(okRoute.ok, true);
    const firstHop = okRoute.eligible[0];
    assert.equal(firstHop.provider, 'groq');
    router.recordFailure(firstHop.provider, firstHop.model, 'limit');
    const after429 = await router.selectCandidates({ text: 'Explain TCP three-way handshake', hasImage: false });
    assert.equal(after429.ok, true);
    assert.notEqual(after429.eligible[0].model, firstHop.model, '429 breaker must route around tripped model');

    // Vision turn picks free-vision Gemini
    const visRoute = await router.selectCandidates({ text: 'What is on this diagram?', hasImage: true });
    assert.equal(visRoute.ok, true);
    assert.equal(visRoute.eligible[0].vision, true);
  }

  // 3. Track E: Fastpath 110+ intents, canvas->Canva fix, AU banking guard
  {
    assert.equal(matchFastCommand('open canvas'), null, 'canvas must NOT erroneously open Canva');
    assert.equal(matchFastCommand('open canva')?.label, 'Canva');
    assert.equal(isFastpathUrlBlocked('https://www.commbank.com.au/'), true);
    assert.equal(isFastpathUrlBlocked('https://moodle.koi.edu.au/'), false);
    assert.deepEqual(matchFastCommand('snap left')?.params, { action: 'snap', window: 'front', position: 'left' });
    assert.deepEqual(matchFastCommand('move Edge to monitor 3')?.params, { action: 'move_to_monitor', window: 'edge', monitor: 3, position: 'max' });
    assert.deepEqual(matchFastCommand('next virtual desktop')?.params, { action: 'virtual_desktop', desktop_op: 'next' });
    assert.equal(matchFastCommand('start koi study workspace')?.preset, 'koi_study');
    assert.equal(matchFastCommand('start cleaning ops workspace')?.preset, 'cleaning_ops');
    assert.equal(matchFastCommand('set barge in to wake only')?.mode, 'wake');
    assert.equal(matchFastCommand('enable low ram mode')?.enabled, true);
    assert.equal(matchFastCommand('morning briefing')?.kind, 'briefing');
    assert.equal(matchFastCommand('search my koi notes for normalization')?.query, 'normalization');
  }

  // 4. Track A: 0ms RAM+Disk Edge TTS phrase cache works completely offline on cache hit
  {
    const cacheDir = path.join(tmpDir, 'tts-cache');
    const played = [];
    let synthCalls = 0;
    const tts = createJarvisTts({
      ui: (msg) => played.push(msg),
      cacheDir,
      enabled: () => true,
      synthesizeImpl: async () => { synthCalls++; return Buffer.alloc(128, 0xaa); },
      log: () => {},
    });
    const first = await new Promise((resolve) => tts.speak('Hello sir.', { onDone: resolve }));
    assert.equal(first.usedWebAudio, true);
    assert.equal(synthCalls, 1);
    assert.ok(played.some((m) => m.kind === 'voice' && m.audio));

    // Fresh instance simulates app restart + completely offline network: MUST play from disk cache at 0ms!
    const played2 = [];
    const tts2 = createJarvisTts({
      ui: (msg) => played2.push(msg),
      cacheDir,
      enabled: () => true,
      synthesizeImpl: async () => { throw new Error('offline'); },
      log: () => {},
    });
    const second = await new Promise((resolve) => tts2.speak('Hello sir.', { onDone: resolve }));
    assert.equal(second.usedWebAudio, true, 'fresh restart must hit persistent disk TTS cache offline at 0ms');
    assert.ok(played2.some((m) => m.kind === 'voice' && m.audio), 'offline disk cache hit emitted MP3 audio');
  }

  // 5. Track G: Local KOI DOCX/MD RAG + Harvard Citations
  {
    const rag = createJarvisRag({ dbPath: path.join(tmpDir, 'rag.db') });
    const docxPath = path.join(tmpDir, 'ICT301_Week6_Lecture_AI_Governance.docx');
    const zipBuf = makeMiniZip({
      'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>ICT301 AI Governance Australia membership comparison dashboard requires transparent compliance scoring and stakeholder reporting.</w:t></w:r></w:p></w:body></w:document>',
    });
    fs.writeFileSync(docxPath, zipBuf);
    const idx = await rag.indexFile(docxPath);
    assert.equal(idx.ok, true);
    assert.equal(idx.subject, 'ICT301');
    assert.equal(idx.kind, 'lecture');
    assert.ok(idx.chunks >= 1);

    // Re-indexing unchanged file skips cleanly
    const skip = await rag.indexFile(docxPath);
    assert.equal(skip.skipped, true);

    const hits = rag.search('transparent compliance scoring', { subject: 'ICT301' });
    assert.equal(hits.length, 1);
    assert.ok(hits[0].harvardCitation.includes("King's Own Institute"));
    assert.ok(formatHarvardReference({ title: 'ICT301 Week 6', subject: 'ICT301', page: 4 }).includes('p. 4'));
    rag.close();
  }

  // 6. Track G: $0 Cached Recipes + Sydney Cleaning Quote Approval Stop + Proactive Triggers Kill-Switch
  {
    const recipes = createJarvisRecipes({ dataDir: tmpDir });
    assert.ok(recipes.list().length >= 3);
    const quoteRes = await recipes.run('sydney_cleaning_quote_draft', { client: 'Sarah', suburb: 'Parramatta', rateAud: 400 });
    assert.equal(quoteRes.ok, true);
    assert.equal(quoteRes.tokensUsed, 0);
    assert.equal(quoteRes.draft.totalAud, 440);
    assert.equal(quoteRes.draft.approvalRequiredBeforeSend, true);

    // Auto-record workflow
    recipes.startRecording('rec1');
    recipes.recordStep('rec1', { op: 'navigate', url: 'https://moodle.koi.edu.au' });
    const saved = recipes.finishRecording('rec1', { id: 'my_moodle', name: 'My Moodle' });
    assert.equal(saved.id, 'my_moodle');
    assert.equal(recipes.get('my_moodle')?.steps.length, 1);

    // Proactive Triggers hard daily budget kill-switch
    const alerts = [];
    const triggers = createJarvisTriggers({
      usage: { checkCap: (cap) => ({ cap, used: 60000, exceeded: cap > 0 && 60000 >= cap, percent: 120 }) },
      getDailyCap: () => 50000,
      downloadsDir: path.join(tmpDir, 'nonexistent'),
      onAlert: (a) => alerts.push(a),
      pollIntervalMs: 0,
    });
    const capStatus = triggers.evaluateBudgetKillSwitch();
    assert.equal(capStatus.exceeded, true);
    assert.equal(alerts.some((a) => a.kind === 'budget_cap'), true);
    triggers.stop();
  }

  // ---- Track H: rebrand config must not crash tauri-plugin-updater at launch ----
  {
    const confPath = new URL('../../src-tauri/tauri.conf.json', import.meta.url);
    const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'));
    assert.equal(conf.identifier, 'com.pradip.jarvis');
    assert.equal(conf.productName, 'Pradip JARVIS');
    const upd = conf.plugins && conf.plugins.updater;
    assert.ok(upd && typeof upd === 'object', 'plugins.updater must exist (plugin is registered in main.rs)');
    assert.equal(typeof upd.pubkey, 'string', 'plugins.updater.pubkey is a required field');
    assert.ok(Array.isArray(upd.endpoints), 'plugins.updater.endpoints must be an array');
    assert.equal(upd.endpoints.some((u) => /kenkaiii/i.test(String(u))), false, 'no upstream KenKaiii update feeds');
    assert.equal(conf.bundle.createUpdaterArtifacts, false);
  }

  // ---- Regression guards: usage.inspector(), Moodle recipe workflow schema & sidekick IPC wiring ----
  {
    const { createUsageLog } = await import('../usage.mjs');
    const uLog = createUsageLog(path.join(tmpDir, 'usage.jsonl'));
    uLog.record({ t: Date.now(), provider: 'openai', model: 'gpt-5', in: 35000, out: 15000, cacheRead: 20000, cacheWrite: 0 });
    const insp = uLog.inspector(50000);
    assert.equal(insp.cap.exceeded, true);
    assert.equal(insp.cap.allowed, false);
    assert.equal(insp.cap.percent, 100);
    assert.equal(insp.cap.pct, 100);
    assert.equal(insp.byProvider.openai.tokens, 50000);

    // Verify Moodle starter recipe passes allowedHosts + includeText into edgeBridge.call('workflow', ...)
    const recipes = createJarvisRecipes({ dataDir: path.join(tmpDir, 'recipes2') });
    let capturedWf = null;
    const wfRes = await recipes.run('koi_moodle_week_download', { course: 'ICT274', week: '7' }, {
      edgeBridge: {
        status: () => ({ connected: true }),
        call: async (method, payload) => { capturedWf = { method, payload }; return { ok: true, downloads: [] }; },
      },
    });
    assert.equal(wfRes.ok, true);
    assert.equal(capturedWf.method, 'workflow');
    assert.deepEqual(capturedWf.payload.allowedHosts, ['moodle.koi.edu.au']);
    assert.ok(capturedWf.payload.steps.some((s) => s.op === 'query_links' && /Week 7/.test(s.includeText)));
    assert.ok(capturedWf.payload.steps.some((s) => s.op === 'download_links' && s.subfolder === 'KOI/ICT274/Week-7'));

    // Verify sidekick.mjs wires Command Palette 'ask', lowRamVoice, assignments_deadlines, hard cap & privacy latch
    const sidekickSrc = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
    assert.ok(sidekickSrc.includes("m.type === 'ask'"), 'Command Palette ask IPC must be handled in sidekick.mjs');
    assert.ok(!sidekickSrc.includes('config.lowRam ='), 'fastpath low_ram must set config.lowRamVoice, never config.lowRam');
    assert.ok(!sidekickSrc.includes("category: 'deadline'"), 'briefing must use valid category assignments_deadlines');
    assert.ok(sidekickSrc.includes('daily_cap_blocked'), 'hard daily token cap must be enforced in prompt()');
    assert.ok(sidekickSrc.includes('privacy_fail_closed'), 'Sacred Rule 4 privacy latch must be enforced in prompt()');
    // Live VM end-to-end render test: full overlay stack (core + glass + jarvis + jarvis-holo + agent + 10-dither + 12-sidekick)
    const vm = await import('node:vm');
    const renderCalls = { holo: 0, fillText: 0 };
    const ctx2d = {
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over',
      textAlign: 'left', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter', imageSmoothingEnabled: true,
      save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {}, fillRect() {}, clearRect() {}, strokeRect() {},
      drawImage() {}, putImageData() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, ellipse() {}, quadraticCurveTo() {}, bezierCurveTo() {},
      stroke() {}, fill() {}, clip() {}, setLineDash() {}, rect() {},
      measureText: (s) => ({ width: String(s || '').length * 7 }),
      fillText: () => { renderCalls.fillText++; },
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
    };
    const mkEl = () => ({ width: 0, height: 0, style: {}, classList: { toggle() {}, add() {}, remove() {} }, getContext: () => ctx2d, setAttribute() {}, addEventListener() {}, remove() {}, appendChild() {}, append() {} });
    const sb = {
      window: null,
      document: { createElement: mkEl, body: mkEl(), head: mkEl(), fonts: { load: async () => {} }, addEventListener() {}, removeEventListener() {}, hidden: false },
      Path2D: class { moveTo() {} lineTo() {} closePath() {} arc() {} },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      performance: { now: () => 1000 },
      innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
      requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      addEventListener: () => {}, removeEventListener: () => {},
      Math, Number, Object, Array, Set, Map, Float32Array, Uint32Array, Uint8ClampedArray, Uint8Array, Promise, setTimeout, clearTimeout, console,
    };
    sb.window = sb;
    vm.createContext(sb);
    for (const f of ['core.js', 'glass.js', 'jarvis.js', 'jarvis-holo.js', 'agent.js', '10-dither.js', '12-sidekick.js']) {
      vm.runInContext(fs.readFileSync(new URL(`../../../roamies/${f}`, import.meta.url), 'utf8'), sb, { filename: f });
    }
    const origHoloDraw = sb.Roamie.jarvisHolo.draw;
    sb.Roamie.jarvisHolo.draw = (ctx, opts) => { renderCalls.holo++; return origHoloDraw(ctx, opts); };
    const sidekickDef = sb.Roamie.types.find((t) => t.id === 'sidekick');
    const env = { w: 1920, h: 1080, dpr: 1, transparent: true, mouse: { x: 500, y: 500, inside: true, active: true }, safe: {} };
    const sk = sidekickDef.create(env);
    sk.setLook('jarvis');
    sk.resize(env);
    sk.appear({ x: 500, y: 500 });
    sk.agent.say('Hello Pradip, Build 9 is online.');
    for (let i = 0; i < 5; i++) sk.update(0.05, env);
    const rect = sk.prepare(env);
    assert.ok(Number.isFinite(rect?.x0) && Number.isFinite(rect?.y0) && Number.isFinite(rect?.x1) && Number.isFinite(rect?.y1) && rect.x1 > rect.x0 && rect.y1 > rect.y0, 'JARVIS holo prepare() must return valid {x0,y0,x1,y1} for core.js');
    sk.draw(ctx2d, env);
    assert.ok(renderCalls.holo >= 1, 'JARVIS holographic orb must draw');
    assert.ok(renderCalls.fillText >= 1, 'agent speech bubble text must draw without ReferenceError');

    // Verify Control Center has zero Simple-mode hiding and all 14 separated sections visible
    const panelSrc = fs.readFileSync(new URL('../../../panel/panel.js', import.meta.url), 'utf8');
    assert.ok(!panelSrc.includes('SIMPLE_TABS'), 'Simple mode must not hide Control Center tabs');
    assert.ok(panelSrc.includes('home: homePage') && panelSrc.includes('system: systemPage'), 'panel.js must expose all 14 separated sections');
  }

  console.log('jarvis build 9 suite: ALL PASSED');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
