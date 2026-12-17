// Pradip JARVIS v3.3.0 (Super Build #10) — Full-Stack Regression & Integration Suite.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { createJarvisRouter, classifyTier, classifySensitivity, PRIVACY_CLASS } from '../jarvis_router.mjs';
import { createJarvisRag } from '../jarvis_rag.mjs';
import { createJarvisFinance } from '../jarvis_finance.mjs';
import { createJarvisTriggers } from '../jarvis_triggers.mjs';
import { createJarvisTts } from '../jarvis_tts.mjs';
import { createJarvisAuthVault } from '../jarvis_auth.mjs';
import { buildCleaningQuoteDraft } from '../jarvis_recipes.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-build10-'));

try {
  // ---- 1. Router: resetBreakers, recordRoute, enriched status, privacy ----
  {
    const router = createJarvisRouter({
      getKey: async () => null,
      isOllamaReachable: async () => false,
    });
    router.recordFailure('groq', 'llama-3.3-70b-versatile', 'rate_limit', 60_000);
    assert.equal(router.status().openBreakers.length, 1);
    router.resetBreakers();
    assert.equal(router.status().openBreakers.length, 0);
    router.recordRoute({ tier: classifyTier({ text: 'write a quick python script' }), provider: 'anthropic', model: 'claude-sonnet-5', sensitive: false });
    const st = router.status();
    assert.equal(st.lastRoute.provider, 'anthropic');
    assert.ok(Array.isArray(st.excluded) && st.excluded.includes('cerebras'));
    assert.equal(router.privacyClassOf('groq'), PRIVACY_CLASS.NON_ZDR_FREE);
    assert.equal(classifySensitivity({ text: 'my CommBank account balance' }).sensitive, true);
  }

  // ---- 2. KOI Local RAG: indexFile, listDocs, search, deleteDoc ----
  {
    const rag = createJarvisRag({ dbPath: path.join(tmpDir, 'rag.db') });
    const noteFile = path.join(tmpDir, 'ICT301_Week6.md');
    fs.writeFileSync(noteFile, '# Week 6 Cloud Architecture\nMicroservices communicate over REST and gRPC with circuit breakers and health checks.');
    const res = await rag.indexFile(noteFile, { subject: 'ICT301' });
    assert.equal(res.ok, true);
    const docs = rag.listDocs(10);
    assert.equal(docs.length, 1);
    assert.equal(docs[0].subject, 'ICT301');
    const hits = rag.search('circuit breakers', { limit: 3 });
    assert.ok(hits.length >= 1 && hits[0].harvardCitation.includes('ICT301'));
    assert.equal(rag.deleteDoc(docs[0].id), true);
    assert.equal(rag.listDocs(10).length, 0);
    rag.close();
  }

  // ---- 3. Finance: recordTransaction, listTransactions, upcomingBills, markBillPaid, cleaning quote ----
  {
    const fin = createJarvisFinance({ dbPath: path.join(tmpDir, 'fin.db') });
    fin.recordTransaction({ kind: 'income', amount: 1200, category: 'cleaning', description: 'Bond clean Parramatta' });
    fin.recordTransaction({ kind: 'expense', amount: 85.5, category: 'supplies', description: 'Microfibre & eco spray' });
    const recent = fin.listTransactions({ limit: 10 });
    assert.equal(recent.length, 2);
    const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const bill = fin.addBillReminder({ title: 'Sydney Rent', kind: 'rent', amount: 420, dueDate: soon });
    assert.equal(fin.upcomingBills(7).length, 1);
    assert.equal(fin.markBillPaid(bill.id), true);
    assert.equal(fin.upcomingBills(7).length, 0);
    const sum = fin.summary({});
    assert.equal(sum.incomeCents, 120000);
    assert.equal(sum.expenseCents, 8550);
    fin.close();

    const quote = buildCleaningQuoteDraft({ client: 'Alex', suburb: 'Parramatta', service: 'End of Lease', bedrooms: 2, bathrooms: 2, rateAud: 400 });
    assert.equal(quote.draftOnly, true);
    assert.equal(quote.approvalRequiredBeforeSend, true);
    assert.equal(quote.gstAud, 40);
    assert.equal(quote.totalAud, 440);
  }

  // ---- 4. Triggers: per-trigger toggles & getStatus ----
  {
    const alerts = [];
    const tr = createJarvisTriggers({
      onAlert: (a) => alerts.push(a),
      pollIntervalMs: 0,
      enabledMap: { bill_due: false },
    });
    const st1 = tr.getStatus();
    assert.equal(st1.triggers.find((t) => t.id === 'bill_due').enabled, false);
    const st2 = tr.setTriggerEnabled('bill_due', true);
    assert.equal(st2.triggers.find((t) => t.id === 'bill_due').enabled, true);
    tr.stop();
  }

  // ---- 5. TTS: setProsody, getProsody, clearCache ----
  {
    const cacheDir = path.join(tmpDir, 'tts-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'phrase.mp3'), Buffer.from('abc'));
    const tts = createJarvisTts({ ui: () => {}, cacheDir });
    const p = tts.setProsody({ rate: '+12%', pitch: '-4Hz' });
    assert.equal(p.rate, '+12%');
    assert.equal(p.pitch, '-4Hz');
    assert.equal(tts.getProsody().rate, '+12%');
    assert.equal(tts.getProsody().pitch, '-4Hz');
    const clr = tts.clearCache();
    assert.equal(clr.cleared, 1);
  }

  // ---- 6. Auth Vault v3.3 status + tauri.conf.json v3.3.0 ----
  {
    const vault = createJarvisAuthVault({ dataDir: path.join(tmpDir, 'vault') });
    vault.set('jarvis-nvidia-nim', 'nvapi-test-1234');
    const st = vault.getVaultStatus();
    assert.match(st.brand, /3\.3/);
    assert.equal(st.keyCount, 1);
    assert.ok(st.netGuardHosts >= 10);

    const conf = JSON.parse(fs.readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    assert.equal(conf.version, '3.4.0');
    assert.equal(conf.identifier, 'com.pradip.jarvis');
    assert.equal(conf.productName, 'Pradip JARVIS');
  }

  // ---- 7. Live Node VM check of ALL 14 Control Center sections & DOM ID match ----
  {
    const html = fs.readFileSync(new URL('../../../panel/index.html', import.meta.url), 'utf8');
    const panelSrc = fs.readFileSync(new URL('../../../panel/panel.js', import.meta.url), 'utf8');
    const EXPECTED_SECTIONS = [
      'home', 'workspaces', 'router', 'providers', 'skills',
      'koi', 'finance', 'recipes', 'memory',
      'mic', 'voiceout', 'display',
      'security', 'system',
    ];
    assert.ok(!panelSrc.includes('SIMPLE_TABS'), 'Simple mode hiding must be completely removed');
    assert.ok(!html.includes('id="head-mode"'), 'index.html must not have Simple/Pro toggle button');
    assert.ok(html.includes('id="head-model"'), 'top-bar 1-click AI model switcher must exist');
    for (const sec of EXPECTED_SECTIONS) {
      assert.ok(html.includes(`id="nav-${sec}"`), `index.html missing nav-${sec}`);
      assert.ok(html.includes(`id="pane-${sec}"`), `index.html missing pane-${sec}`);
    }

    // Minimal faithful DOM to execute panel.js live across all 14 sections!
    class FakeNode {
      constructor(tag, id = '') {
        this.tagName = String(tag).toUpperCase();
        this.id = id;
        this.children = [];
        this.parentElement = null;
        this.attrs = new Map();
        this.dataset = {};
        this.style = { setProperty() {} };
        this.listeners = new Map();
        this.className = '';
        this.hidden = false;
        this.disabled = false;
        this.value = '';
        this.textContent = '';
        this.innerHTML = '';
        this.scrollTop = 0;
        this.scrollWidth = 100;
        this.clientWidth = 100;
        this.offsetWidth = 100;
        this.offsetHeight = 32;
        this.isConnected = true;
        this.offsetParent = {};
        this.classList = {
          _s: new Set(),
          add: (...a) => { a.forEach((x) => this.classList._s.add(x)); this.className = [...this.classList._s].join(' '); },
          remove: (...a) => { a.forEach((x) => this.classList._s.delete(x)); this.className = [...this.classList._s].join(' '); },
          toggle: (x, f) => { const on = f === undefined ? !this.classList._s.has(x) : !!f; if (on) this.classList._s.add(x); else this.classList._s.delete(x); this.className = [...this.classList._s].join(' '); return on; },
          contains: (x) => this.classList._s.has(x),
        };
      }
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
      }
      getAttribute(k) { return this.attrs.get(k) ?? null; }
      removeAttribute(k) { this.attrs.delete(k); }
      addEventListener(ev, fn) { if (!this.listeners.has(ev)) this.listeners.set(ev, []); this.listeners.get(ev).push(fn); }
      dispatch(ev, obj = {}) { for (const fn of this.listeners.get(ev) || []) fn({ target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...obj }); }
      click() { this.dispatch('click'); }
      focus() {}
      getClientRects() { return this.hidden ? [] : [{ width: 100, height: 32 }]; }
      getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 32, width: 100, height: 32 }; }
      getContext() { return null; }
      append(...kids) {
        for (const k of kids) {
          if (k == null || k === false) continue;
          const node = typeof k === 'string' ? new FakeNode('#text') : k;
          if (typeof k === 'string') node.textContent = k;
          node.parentElement = this;
          this.children.push(node);
        }
      }
      replaceChildren(...kids) { this.children = []; this.append(...kids); }
      matches() { return false; }
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '.body' && cur.className.includes('body')) return cur;
          if (sel === '.pane' && cur.className.includes('pane')) return cur;
          if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          if (sel.startsWith('.') && n.className && n.className.split(/\s+/).includes(sel.slice(1))) out.push(n);
          else if (sel === '[data-anim]' && n.attrs.has('data-anim')) out.push(n);
          else if (sel.includes('data-k=') && n.attrs.get('data-k') && sel.includes(n.attrs.get('data-k'))) out.push(n);
          for (const c of n.children) walk(c);
        };
        walk(this);
        return out;
      }
    }

    const byId = new Map();
    const reg = (tag, id, cls = '') => {
      const n = new FakeNode(tag, id);
      n.className = cls;
      for (const c of cls.split(/\s+/).filter(Boolean)) n.classList.add(c);
      if (id) byId.set(id, n);
      return n;
    };
    const bodyEl = reg('main', 'main-body', 'body');
    const sideEl = reg('nav', 'side-nav', 'side');
    const frameEl = reg('div', 'frame', 'frame shut');
    for (const id of ['avatar', 'led', 'title', 'ver', 'head-update', 'head-model', 'head-hud', 'head-pin', 'head-quit', 'head-close', 'by', 'now', 'saying', 'note', 'tip']) {
      reg(id === 'head-model' ? 'select' : id === 'avatar' ? 'canvas' : 'div', id);
    }
    for (const id of ['tp-tts', 'tp-stt', 'tp-wake', 'tp-edge', 'tp-cache', 'tp-ram', 'tp-shield']) {
      const p = reg('span', id, 'tpill');
      const v = reg('strong', '', 'tval');
      p.append(v);
    }
    for (const sec of EXPECTED_SECTIONS) {
      const nb = reg('button', `nav-${sec}`, 'px navi');
      nb.setAttribute('data-page', sec);
      sideEl.append(nb);
      const pn = reg('section', `pane-${sec}`, 'pane');
      pn.hidden = sec !== 'home';
      bodyEl.append(pn);
    }

    const sentMsgs = [];
    const sb = {
      window: null,
      __TAURI__: { core: { invoke: async (cmd, args) => { sentMsgs.push({ cmd, args }); return null; } } },
      document: {
        title: '',
        hidden: false,
        activeElement: null,
        getElementById: (id) => byId.get(id) || null,
        createElement: (tag) => new FakeNode(tag),
        querySelector: (sel) => (sel === '.side' ? sideEl : sel === '.body' ? bodyEl : bodyEl.querySelector(sel)),
        querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
        addEventListener() {},
      },
      CSS: { escape: (s) => String(s) },
      navigator: { platform: 'Win32', clipboard: { writeText: async () => {} } },
      location: { search: '' },
      localStorage: { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); } },
      matchMedia: () => ({ matches: true }),
      devicePixelRatio: 1,
      innerWidth: 1280,
      innerHeight: 800,
      fetch: async () => ({ json: async () => ({ updates: [] }) }),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      addEventListener() {},
      getComputedStyle: () => ({ rowGap: '8px' }),
      setTimeout: (fn) => { return 1; },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      Date, Math, Number, String, Boolean, Object, Array, Map, Set, RegExp, JSON, Promise, console, URLSearchParams,
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(panelSrc, sb, { filename: 'panel.js' });

    // Push a rich Build #10 state snapshot via window.__panel
    const sampleState = {
      version: '3.3.0', os: 'win', snap: true,
      status: { state: 'ready', text: 'Ready' }, busy: false, canNew: true,
      model: { provider: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', providerLabel: 'Anthropic' },
      providers: [
        { id: 'anthropic', label: 'Anthropic', on: true, method: 'oauth', key: true, signedIn: true, models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', levels: ['low', 'high'] }] },
        { id: 'local', label: 'Local models', on: true, method: 'local', models: [{ id: 'local/ollama/qwen3:4b', name: 'qwen3:4b', levels: [] }], textModels: [] },
      ],
      localServers: [{ id: 'ollama', label: 'Ollama', custom: false, on: true, note: '' }],
      recent: [{ at: Date.now() - 5000, kind: 'did', text: 'Test action' }],
      recentActivity: true,
      usage: { requests: 5, tokens: 10000, input: 6000, cacheRead: 25000, out: 4000 },
      usageHistory: [{ day: '2026-12-16', tokens: 10000, requests: 5 }],
      usageTotals: { week: { tokens: 50000, requests: 25 }, month: { tokens: 120000, requests: 60 } },
      tokenInspector: { cap: { exceeded: false, used: 10000, cap: 150000, percent: 7 }, byProvider: { anthropic: { tokens: 10000 } } },
      dailyTokenCap: 150000, bargeInMode: 'wake',
      routerStatus: { openBreakers: [], lastRoute: { tier: 'fast', provider: 'anthropic', model: 'claude-haiku-5-5' } },
      facts: [{ id: 'f1', text: 'KOI student' }], commitments: [{ id: 'c1', text: 'Lab 6', when: 'Fri', overdue: false }],
      jobs: [], skills: [], connections: [], trustAll: false, learnSkills: true,
      name: 'JARVIS', look: 'jarvis', looks: [['jarvis', 'JARVIS'], ['classic', 'Roamie']],
      size: 'default', sizes: [['default', 'Default'], ['small', 'Small'], ['cursor', 'Cursor']],
      replies: 'text', keepReplies: false, tts: 'fish', sound: true, volume: 100, actions: true, skipAllow: false, lite: false, tokenSaver: true, visibleCursor: true,
      hybrid: { on: true, jobs: [{ kind: 'code', label: 'Coding', value: '' }], active: '' },
      subagents: { on: false, delegate: 'ask', crew: [{ id: 'scout', label: 'Scout', hint: 'Web', value: '', via: '', uses: '' }] },
      efforts: { default: '' }, fallbacks: { on: false, slots: ['', ''], limited: [], using: '' },
      voice: { on: true, keys: 'Ctrl+Alt', ready: true, mac: false, autoListen: true, liveVoice: true, listenEvery: false, listenSecs: 8, listenChoices: [5, 8], snoozeListen: true, wake: true, wakeWord: true, wakeName: 'Jarvis', wakeState: 'listening', micSensitivity: 0.5, pauseSecs: 1, sttProvider: 'groq', sttEngine: 'groq', sttProviders: [{ id: 'groq', name: 'Groq', site: 'https://console.groq.com/keys', hasKey: true }], lowRamVoice: false, mics: [{ id: 'm1', name: 'Mic' }], mic: '', micAuto: 'Mic', download: null },
      shortcuts: { talk: { value: 'control+option', pairs: [['control+option', 'Ctrl+Alt']] }, keys: [{ id: 'summon', words: 'Ctrl+Shift+S' }, { id: 'palette', words: 'Ctrl+Shift+Space' }] },
      writeKeys: { value: 'off', pairs: [['option+shift', 'Alt+Shift']] },
      notch: 'off', notchReal: false, brief: { on: true, todoist: false, canTodoist: true }, focus: { until: null, task: '', list: ['YouTube'] }, sync: { dir: '', at: null, error: null }, gameMode: true, login: { on: true }, update: {},
      jarvisV3: { edgeNeuralVoice: true, ttsStatus: { circuitOpen: false }, fsmState: 'IDLE', voiceBargeIn: true, sileroVad: true, openWakeWord: true, wakePack: { installed: true, missing: [], corrupt: [] }, panelPinned: true, tainted: false, edgeBridge: { connected: true, paused: false, tabCount: 3, activeTab: { title: 'Moodle' } }, liveFront: { app: 'Code', title: 'Roamies' }, cacheHitPct: 80 },
      jarvis10: {
        hybridCascade: true, allowZdrForSensitive: true, allowPaidBurst: true, sessionPrivacyLatch: false, koiGroundedOnly: false, classicDither: false,
        ollamaConfig: { modelsDir: 'G:\\OllamaModels', keepAlive: '2m', fastModel: 'qwen3:4b', visionModel: 'qwen2.5vl:3b' },
        routerKeys: [{ id: 'groq', label: 'Groq', hasKey: true }],
        vault: { brand: 'Pradip-JARVIS-v3.3', dpapiActive: true, keyCount: 1, netGuardHosts: 14 },
        rag: { docCount: 1, chunkCount: 10, bySubject: [{ subject: 'ICT301', docs: 1 }], docs: [{ id: 'd1', subject: 'ICT301', title: 'W6.pdf', chunks: 10 }] },
        recipes: [{ id: 'koi_moodle_week_download', name: 'KOI Moodle', description: 'Download', kind: 'edge_workflow', builtin: true }],
        triggers: { triggers: [{ id: 'koi_deadlines', label: 'KOI Deadlines', enabled: true }], recentAlerts: [] },
        workspacePresets: { koi_study: { label: 'KOI Study', desc: 'Moodle + Word', builtin: true } },
        finance: { summary: { formatted: { income: 'AUD $100.00', expense: 'AUD $50.00', net: 'AUD $50.00' } }, recent: [], bills: [] },
        memoryV3: { items: [{ id: 'm1', category: 'personal_profile', key: 'name', content: 'Pradip' }], ftsReady: true },
        clipboardRing: [{ id: 'c1', text: 'hello', app: 'Code', at: Date.now() }],
        ttsProsody: { rate: '+6%', pitch: '-2Hz' },
        selfBench: { rssMb: 85, heapMb: 40, freeRamMb: 5120, totalRamMb: 15800, uptimeSec: 120, fsmState: 'IDLE' },
      },
    };
    sb.window.__panel({ kind: 'state', state: sampleState });
    assert.ok(byId.get('head-model').children.length >= 2, 'top-bar model switcher populated with providers');

    // Click EVERY SINGLE ONE of the 14 separated sidebar buttons and assert non-empty rendered content!
    for (const sec of EXPECTED_SECTIONS) {
      byId.get(`nav-${sec}`).click();
      const pane = byId.get(`pane-${sec}`);
      assert.equal(pane.hidden, false, `pane-${sec} must be visible after clicking nav-${sec}`);
      assert.ok(pane.children.length >= 1, `pane-${sec} must render UI groups`);
    }

    // Verify top-bar model switcher sends model:<provider>:<id>
    const sel = byId.get('head-model');
    sel.value = 'local:local/ollama/qwen3:4b';
    sel.dispatch('change');
    assert.ok(sentMsgs.some((m) => m.args?.msg?.id === 'model:local:local/ollama/qwen3:4b'), 'top-bar switcher sends model change');

    // Verify reply_preview, rag_results, and cleaning_quote panel messages work without error
    sb.window.__panel({ kind: 'nav', page: 'home' });
    sb.window.__panel({ kind: 'reply_preview', text: 'All systems nominal, sir.', at: Date.now() });
    sb.window.__panel({ kind: 'nav', page: 'koi' });
    sb.window.__panel({ kind: 'rag_results', query: 'cloud', hits: [{ subject: 'ICT301', title: 'W6.pdf', snippet: 'Circuit breakers', citation: 'KOI (2026) W6' }] });
    sb.window.__panel({ kind: 'nav', page: 'finance' });
    sb.window.__panel({ kind: 'cleaning_quote', draft: buildCleaningQuoteDraft({ client: 'Test', rateAud: 300 }) });
  }

  // ---- 8. Verify host.js Esc non-hijacking + workplace.js proactive_alert + Edge content.js diffing ----
  {
    const hostSrc = fs.readFileSync(new URL('../../../roamies/host.js', import.meta.url), 'utf8');
    const upBody = hostSrc.slice(hostSrc.indexOf('const up = () =>'), hostSrc.indexOf(';', hostSrc.indexOf('const up = () =>')));
    assert.ok(upBody.length > 20 && !upBody.includes('visible'), 'host.js up() must NOT hijack global Esc on passive visible orb');
    assert.ok(hostSrc.includes("m.kind === 'palette_toggle'"), 'host.js must handle global palette_toggle');
    assert.ok(hostSrc.includes("m.kind === 'classic_dither'"), 'host.js must handle classic_dither toggle');

    const hudSrc = fs.readFileSync(new URL('../../../hud/workplace.js', import.meta.url), 'utf8');
    assert.ok(hudSrc.includes('proactive_alert'), 'workplace.js must render proactive_alert banners');
    assert.ok(hudSrc.includes('Math.min(window.devicePixelRatio || 1, 1.5)'), 'workplace.js must cap canvas DPR at 1.5');

    const edgeContentSrc = fs.readFileSync(new URL('../../../../extensions/jarvis-edge/content.js', import.meta.url), 'utf8');
    assert.ok(edgeContentSrc.includes('isVisible') && edgeContentSrc.includes('lastSnapshot'), 'Edge content.js must support visible-only matching and revision diffing');
    const edgeBgSrc = fs.readFileSync(new URL('../../../../extensions/jarvis-edge/background.js', import.meta.url), 'utf8');
    assert.ok(edgeBgSrc.includes('E_TAB_CLOSED') && edgeBgSrc.includes('background === true'), 'Edge background.js must support non-focusing background workflows and lost-tab safety');
  }

  // ---- 9. Build #10.1 (v3.3.1) Hotfix Regression Gates ----
  {
    const { buildPersistentSapiWorkerCommand, buildSapiEncodedCommand } = await import('../jarvis_sapi.mjs');
    const workerPs = Buffer.from(buildPersistentSapiWorkerCommand(), 'base64').toString('utf16le');
    const oneShotPs = Buffer.from(buildSapiEncodedCommand('Systems ready'), 'base64').toString('utf16le');
    assert.ok(workerPs.includes("$ProgressPreference = 'SilentlyContinue'"), 'persistent SAPI worker must silence CLIXML progress');
    assert.ok(oneShotPs.includes("$ProgressPreference = 'SilentlyContinue'"), 'one-shot SAPI command must silence CLIXML progress');

    const hostSrc = fs.readFileSync(new URL('../../../roamies/host.js', import.meta.url), 'utf8');
    assert.ok(hostSrc.includes("if (m.kind === 'greet') { if (!monActive) return;"), 'dormant monitor overlays must not greet');
    assert.match(hostSrc, /if \(!monActive\) \{\s+if \(a\.visible\) a\.hide\(\{ instant: true \}\);/, 'dormant monitor overlays must never show on summon');
    assert.ok(hostSrc.includes("invoke('set_avatar_visible', { on: false })"), 'summon hide must sync SIDEKICK_VISIBLE immediately');

    const sidekickSrc = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
    assert.ok(sidekickSrc.includes('const sttKeyCache = new Map()'), 'sidekick must cache decrypted STT keys in RAM');
    assert.ok(sidekickSrc.includes('jarvisAuthVault.get(spec.secret)'), 'readSttKey must check jarvisAuthVault');
    assert.ok(sidekickSrc.includes('if (shuttingDown || process.stdout.destroyed'), 'send() must guard against EPIPE during shutdown');
    assert.ok(sidekickSrc.includes("reason: 'draw_done'"), 'draw_done must exit THINK when autoTurn is null');
    assert.ok(sidekickSrc.includes("reason: 'reply_said'"), 'reply_said must exit THINK/SPEAK for paid TTS');

    const onnxSrc = fs.readFileSync(new URL('../../src-tauri/voice-win/src/onnx.rs', import.meta.url), 'utf8');
    assert.ok(onnxSrc.includes('static ENV: Mutex<Option<Environment>>'), 'voice-win onnx.rs must share one process-wide ORT Environment');

    const mainRs = fs.readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8');
    assert.ok(mainRs.includes('fn normalize_screens('), 'main.rs screens() must canonically sort monitors so watch_screens never loops');
  }

  // ---- 10. Build #11 (v3.4.0) Super Build Regression Gates ----
  {
    const { matchFastCommand } = await import('../jarvis_fastpath.mjs');
    const { createJarvisRouter, HYBRID_MODES, probeLocalServers } = await import('../jarvis_router.mjs');

    // Fast-path: MS Edge, polite suffixes, open-in-Edge, typed domains, and 1-command YouTube play
    const fEdge = matchFastCommand('Hey JARVIS open MS Edge for me please');
    assert.equal(fEdge?.kind, 'open');
    assert.equal(fEdge?.target, 'msedge');
    const fYtInEdge = matchFastCommand('open youtube in ms edge');
    assert.equal(fYtInEdge?.kind, 'open');
    assert.equal(fYtInEdge?.app, 'msedge');
    assert.ok(String(fYtInEdge?.target || '').includes('youtube.com'));
    const fDomain = matchFastCommand('open github.com');
    assert.equal(fDomain?.kind, 'open');
    assert.equal(fDomain?.target, 'https://github.com');
    const fKoiEdge = matchFastCommand('go to koi.edu.au in ms edge');
    assert.equal(fKoiEdge?.kind, 'open');
    assert.equal(fKoiEdge?.app, 'msedge');
    assert.equal(fKoiEdge?.target, 'https://koi.edu.au');
    const fYtPlay = matchFastCommand('play lo-fi study beats on youtube');
    assert.equal(fYtPlay?.kind, 'youtube_play');
    assert.equal(fYtPlay?.query, 'lo-fi study beats');
    assert.equal(matchFastCommand('play the next video on youtube'), null);
    assert.equal(matchFastCommand('switch to dark mode'), null);
    // Sacred Rule 4: banking domains must remain blocked even on go-to fast-path (with dots preserved!)
    assert.equal(matchFastCommand('go to commbank.com.au'), null);

    // Hybrid Local + Cloud Router modes & non-throwing local server discovery
    assert.deepEqual(HYBRID_MODES, ['auto_hybrid', 'local_first', 'cloud_first', 'local_only']);
    const routerLocal = createJarvisRouter({
      getKey: async () => 'gsk_test_key',
      getFreeRamMb: () => 5200,
      isOllamaReachable: async () => true,
      getHybridMode: () => 'local_first',
    });
    const lf = await routerLocal.selectCandidates({ text: 'hello world' });
    assert.equal(lf.ok, true);
    assert.equal(lf.eligible[0].provider, 'local', 'local_first must place local Ollama first when reachable & RAM ready');
    const lo = await routerLocal.selectCandidates({ text: 'hello world', hybridMode: 'local_only' });
    assert.equal(lo.ok, true);
    assert.ok(lo.eligible.every((h) => h.provider === 'local'), 'local_only must strictly exclude cloud hops');
    const probed = await probeLocalServers({
      fetchImpl: async (url) => ({
        ok: url.includes('11434'),
        json: async () => ({ models: [{ name: 'qwen3:4b' }] }),
      }),
      getFreeRamMb: () => 4096,
    });
    assert.equal(probed.anyOnline, true);
    assert.equal(probed.ramReadyText, true);
    assert.equal(probed.engines.find((e) => e.id === 'ollama')?.models[0], 'qwen3:4b');

    // Mid-sentence Fish/Gemini speech cutoff fix + ROAMIES_BG=0 visible cursor
    const sidekickSrc = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
    assert.ok(sidekickSrc.includes("reason: 'paid_tts_playing'"), 'paid TTS must transition THINK -> SPEAK instead of 1.8s COOLDOWN');
    assert.ok(sidekickSrc.includes("process.env.ROAMIES_BG = config.visibleCursor === false ? '1' : '0'"), 'visibleCursor must set ROAMIES_BG=0 so hands-win glides visibly');
    assert.ok(sidekickSrc.includes("act === 'voice_enroll_start'"), 'sidekick must handle voice enrollment calibration');
    assert.ok(sidekickSrc.includes("act === 'hybrid_mode'"), 'sidekick must handle hybrid_mode updates');

    // Iron Man Mark-85 suit head inside big round Stark orb + zero shadowBlur
    const holoSrc = fs.readFileSync(new URL('../../../roamies/jarvis-holo.js', import.meta.url), 'utf8');
    assert.ok(holoSrc.includes('drawSuitOuter') && holoSrc.includes('drawFaceplate'), 'big round JARVIS orb must render sculpted Iron Man Mark-85 suit head');
    assert.ok(!/\bshadowBlur\s*=/.test(holoSrc), 'jarvis-holo.js must never assign shadowBlur');

    // Edge extension youtube_play, toggle_pause, drag (using resolveTarget, never undefined findElement), and MV3 keepalive >= 0.5
    const edgeBgSrc = fs.readFileSync(new URL('../../../../extensions/jarvis-edge/background.js', import.meta.url), 'utf8');
    const edgeCtSrc = fs.readFileSync(new URL('../../../../extensions/jarvis-edge/content.js', import.meta.url), 'utf8');
    assert.ok(edgeBgSrc.includes("method === 'youtube_play'"), 'Edge background.js must support 1-call youtube_play');
    assert.ok(edgeBgSrc.includes("method === 'toggle_pause'"), 'Edge background.js must support toggle_pause RPC');
    assert.ok(edgeBgSrc.includes('periodInMinutes: 0.5'), 'MV3 keepalive alarm must obey >= 0.5 min floor');
    assert.ok(edgeCtSrc.includes("action === 'drag'"), 'Edge content.js must support smooth pointer drag');
    assert.ok(!edgeCtSrc.includes('findElement('), 'content.js drag must use resolveTarget(), never undefined findElement()');
    // Paid TTS multi-monitor & draw_done regression guards
    assert.ok(sidekickSrc.includes("reason: 'paid_tts_ended_cooldown'"), 'onSpeechEnded must handle Paid TTS completion across monitors');
    assert.ok(sidekickSrc.includes('!busy && !sapiSpeaking && !voiceFsm.speaking'), 'draw_done must not cut off active Paid TTS');

    // Rust voice-win HighPass85 + VoiceProfile + AUDCLNT fast recovery
    const nvadSrc = fs.readFileSync(new URL('../../src-tauri/voice-win/src/neural_vad.rs', import.meta.url), 'utf8');
    const vmainSrc = fs.readFileSync(new URL('../../src-tauri/voice-win/src/main.rs', import.meta.url), 'utf8');
    assert.ok(nvadSrc.includes('pub struct HighPass85') && nvadSrc.includes('pub struct VoiceProfile'), 'voice-win must include HighPass85 fan filter and VoiceProfile speaker gate');
    assert.ok(vmainSrc.includes('-2004287484') && vmainSrc.includes('voice_enroll'), 'voice-win must handle AUDCLNT_E_DEVICE_INVALIDATED and voice_enroll');
  }

  console.log('jarvis build 10 + 11 suite: ALL PASSED');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
