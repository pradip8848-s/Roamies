# PROGRESS.md — JARVIS Development Log

> Updated continuously after every milestone so any developer or coding agent can resume immediately.

## Current Status Summary
- **Active Phase:** Phase 9 — JARVIS v2 Deep Performance Optimization, Groq Cloud STT, Animated Cursor-Head & Future Backbone
- **Active Branch:** `jarvis/dev` (base: `main` @ `a8f7211`, Roamies `v0.1.54`)
- **Last Updated:** 2026-12-02 (UTC)

### Completed
- [x] Cloned `https://github.com/KenKaiii/Roamies` to `/home/antigravity/Roamies` and created branch `jarvis/dev`.
- [x] Verified licence: **GNU AGPL-3.0-only** (`LICENSE`), Parakeet TDT 0.6B v3 model under **CC BY 4.0** (`THIRD_PARTY_NOTICES.md`).
- [x] Audited complete repository architecture (Tauri 2 Rust shell, `voice-win` Rust + Parakeet ONNX helper, `hands-win` Win32/UIA/OCR helper, Node.js >=22 sidecar, overlay/panel/onboarding UI, GitHub Actions CI/Release).
- [x] Installed sidecar dependencies (`npm ci`) and verified baseline sidecar test suite: **`npm test` — PASS (exit 0)**.
- [x] Installed Linux build deps (`libasound2-dev`, `pkg-config`, `sox`) and verified `voice-win` baseline unit tests: **`cargo test --release` — 29 passed, 0 failed**.
- [x] Verified `hands-win` baseline logic test: **`cargo test` — 1 passed, 0 failed**.
- [x] Built release `roamies-voice` binary, downloaded verified Parakeet TDT 0.6B v3 ONNX model (`~/models/parakeet`) + ONNX Runtime 1.31.0 (`showcase/tauri/src-tauri/onnxruntime/libonnxruntime.so`).
- [x] Verified real local transcription: `roamies-voice --transcribe` transcribed `"Hey Jarvis, what time is it?"` in 1.41s (model load 5.7s).
- [x] Synthesised 168-file multi-voice Piper TTS wake-word test corpus (`/tmp/wake-corpus/`, 14 phrases × 6 en_US/en_GB voices × clean & noisy) via `showcase/tauri/src-tauri/voice-win/tests/corpus/`.
- [x] Completed root-cause analysis of why `"Hey Jarvis"` wake-word activation fails or stalls on Windows 11 (6 concrete bugs documented in `PROJECT_CONTEXT.md` Section 5).
- [x] Ran baseline clean `"Hey Jarvis"` end-to-end wake-word benchmark (`bench_wake.py`, real `roamies-voice` + Parakeet TDT 0.6B v3): **8/8 clean recall (100%), 0/8 false positives (0%)**.
- [x] Implemented Phase 1 hands-free wake-word fixes:
  - Auto-default `wakeName` to `"Jarvis"` when JARVIS look is selected (`sidecar/wakename.mjs`, `sidecar/sidekick.mjs`).
  - Re-sync `voiceConfig()`, `micPick()`, and `wake_hold` on `voice_ready` so helper restarts never drop wake-word settings (`sidecar/sidekick.mjs`).
  - Fixed `tick_wake` utterance lock-out when continuous background noise/speech lacks a 0.7s silent gap (`voice-win/src/main.rs`).
  - Added configurable mic sensitivity (`sensitivity: 0.0..=1.0`) and listening timeouts (`pauseSecs`, `listenSecs`) wired end-to-end (`voice-win` ↔ `src-tauri` ↔ `sidecar`).
  - Added `"ok"` / `"okay"` greetings for `"Okay Jarvis"` / `"OK Jarvis"` (`voice-win/src/wake.rs`).
  - Added explicit `wake_state` telemetry (`listening`, `paused`, `off`, `mic_denied`, `backoff`) forwarded from `voice-win` → `src-tauri/src/voice.rs` → overlays & sidecar.
- [x] Verified updated `voice-win` Rust unit tests: **`cargo test --release` — 32 passed, 0 failed** (including 3 new tests for continuous-noise wake recovery, mic sensitivity, and timeout clamping).
- [x] Verified noisy-corpus `"Hey Jarvis"` wake benchmark on updated `roamies-voice` + Parakeet TDT 0.6B v3: **7/7 noisy recall (100%), 0/4 noisy false positives (0%)** (combined with clean: **15/15 recall, 0/12 FP**).
- [x] Wired Listening panel UI controls (`showcase/panel/panel.js`) for live `wakeState` status, Microphone sensitivity (`Low`/`Normal`/`High`/`Max`), and Pause before sending (`1s`/`1.5s`/`2s`/`3s`).
- [x] **Phase 2 (Memory):** Implemented encrypted 12-category SQLite personal memory (`sidecar/jarvis_memory.mjs`, AES-256-GCM, secret-scrubbing guard, confirmed-vs-assumed, seeded with Pradip's Sydney/AUD/KOI/ICT201/ICT274/ICT301/ICT303/work profile) + protected `.jarvis-memory.key` in `safety.mjs` & `safety.test.mjs`.
- [x] **Phase 3 & 4 (Connectors & Academic Docs):** Implemented OAuth 2.0 PKCE + prompt-injection untrusted-content isolation + Gmail / Microsoft Outlook (Graph) / Google Drive / Moodle Web Services clients (`sidecar/jarvis_connectors.mjs`), plus zero-dependency KOI-formatted `DOCX`, `PDF`, `XLSX`, `PPTX` generator with Harvard referencing (`sidecar/jarvis_docs.mjs`).
- [x] **Phase 6 (AUD Personal Finance):** Implemented SQLite AUD personal finance & household expense-splitting module (`sidecar/jarvis_finance.mjs` — integer cents, repayment balances, bills, savings goals, zero autonomous transfers).
- [x] Wired all JARVIS tools into the live agent (`sidecar/jarvis_tools.mjs` → `tools.mjs` & `sidekick.mjs`), set fresh-install defaults to `look: 'jarvis'`, `wakeWord: true`, `liveVoice: true`, `autoListen: true`, and created `.env.example`.
- [x] Added free offline Windows SAPI voice (`sidecar/jarvis_sapi.mjs`), sub-second fast-path voice commands (`sidecar/jarvis_fastpath.mjs`), and OTP/key/card redaction.
- [x] **Phase 7 (Iron Man Stark HUD & 3-Monitor Holographic Overlay):**
  - Built High-DPI anti-aliased Iron Man holographic optical renderer (`showcase/roamies/jarvis-holo.js`) replacing chunky 4px pixel rendering for `look === 'jarvis'` (3D geodesic neural sphere, 48-ray voice equalizer, Arc-Reactor core, cursor-pet targeting reticle with trail-aware bounds).
  - Built Fixed-Monitor Full-Screen Workplace Command Center HUD (`showcase/hud/workplace.html`, `workplace.css`, `workplace.js`) triggered by `"Jarvis, setup my workplace"` (or `"on monitor 1/2/3"` / tray menu), with toggleable Iron Man Armor Bust / 3D Neural Core, live Sydney clock & weather, real Windows telemetry (`sidecar/jarvis_telemetry.mjs`), quick launchers, KOI/AUD Finance/Memory hub, media controls, and confirmation-gated Lock.
  - Upgraded Rust Tauri shell (`showcase/tauri/src-tauri/src/main.rs`) with real-time 3-monitor cursor-pet roaming (`should_follow_screen`, `follow_sidekick_smooth`), `jarvis-workplace-hud` window lifecycle (`open_workplace_hud`, `close_workplace_hud`, `to_workplace_hud`, `hud_action`), and bundled `../hud` in `showcase/tauri/build.sh`.
- [x] Verified full automated test suites:
  - Sidecar (`npm test` + `npm run build`): **exit 0** (all Roamies tests + `jarvis_telemetry`, `jarvis_fastpath`, `jarvis_holo`, `jarvis_memory`, `jarvis_finance`, `jarvis_docs`, `jarvis_connectors`).
  - Tauri shell (`cargo test --bin roamies`): **30 passed, 0 failed** (including `workplace_hud_picks_external_monitor_by_default_and_clamps_requests` and `sidekick_follows_cursor_across_monitors_when_safe`).
  - Voice & Hands Rust helpers: `voice-win` **32 passed, 0 failed**; `hands-win` **1 passed, 0 failed**.

- [x] **Phase 8 (Microsoft Edge MV3 Command Bridge Extension):**
  - Built `extensions/jarvis-edge/` (MV3 `manifest.json`, resilient `background.js` with 20s heartbeat + `chrome.alarms` keepalive, `content.js` semantic DOM/Shadow-DOM reader + React-safe form actor + HTML5 media controller + cyan Iron Man reticle + double-Esc kill switch, `safety.js` hardcoded password/OTP/card firewall, Stark-themed `sidepanel.{html,css,js}`, and high-DPI arc-reactor icons).
  - Built zero-dependency authenticated `127.0.0.1` RFC 6455 WebSocket bridge (`sidecar/jarvis_browser_bridge.mjs`) and 7-tool Edge AI suite (`sidecar/jarvis_browser_tools.mjs`).
  - Wired fast-path Edge voice shortcuts (`sidecar/jarvis_fastpath.mjs`), tray `Copy Edge Bridge Token`, and live Workplace HUD `EDGE LINK` badge (`showcase/hud/workplace.{html,css,js}`).
- [x] **Phase 9 (JARVIS v2 Performance, Groq Cloud STT, Animated Cursor-Head & Future Backbone):**
  - Fixed `voice-win/src/main.rs` `open_audio()` resetting user `micSensitivity` back to `0.5`, added Jarvis phonetic wake aliases (`wake.rs`), capped ONNX threads `8 -> 4`, tightened pause/tail timers, and added `--cloud-stt` / `--no-model` Low-RAM WAV export.
  - Built multi-provider Cloud STT (`sidecar/jarvis_stt.mjs`: Groq `whisper-large-v3-turbo` default, OpenAI `gpt-transcribe`, Deepgram `nova-3`, instant local fallback + guaranteed temp WAV cleanup) and DPAPI key controls in `showcase/panel/panel.js`.
  - Fixed SAPI/mic self-hearing & `nothing_heard` race (`sidecar/sidekick.mjs`) and upgraded `sidecar/jarvis_sapi.mjs` to a single persistent warm PowerShell SAPI worker with sentence-by-sentence streaming.
  - Built `sidecar/jarvis_core.mjs` modular backbone (event bus, live token/latency/STT/RAM metrics, unified human-in-the-loop approval queue), live HUD `STT / TOKENS` pill, and cache-stable Token Saver (~60–65% fewer input tokens).
  - Eliminated telemetry PowerShell/NVIDIA spikes (`sidecar/jarvis_telemetry.mjs`), HUD per-frame reflows (`showcase/hud/workplace.js` `ResizeObserver` + DPR 1.5 cap + hidden-tab pause), and cursor Win32 IPC spam (`src-tauri/src/main.rs` `geom_cache`).
  - Upgraded cursor companion to animated High-DPI **Holographic JARVIS Cursor-Head** (`showcase/roamies/jarvis-holo.js`, `host.js`), smooth visible OS cursor glide + cyan click shockwaves (`hands-win/src/act.rs`, `src-tauri/src/main.rs`, `extensions/jarvis-edge/content.js`), and blocked terminal website/login commands (`sidecar/tools.mjs`, `sidecar/sidekick.mjs`).

- [x] **Phase 9B (Build #6 Live-Test Hotfixes & Personality Upgrade):**
  - Fixed Windows PowerShell 5.1 (.NET 4.8) `.Split(":", 4)` bug in `jarvis_sapi.mjs` that caused SAPI to hang `sapiSpeaking=true` and lock out wake/auto-listen; upgraded worker to non-blocking `SpeakAsync` + `ReadLineAsync` (<35ms instant interrupt) + Node safety watchdog.
  - Enabled mid-task voice barge-in interruption (wake stays armed while thinking/working, plus zero-token `"Hey Jarvis, stop"` fast-path).
  - Restored full on-screen `draw` tool + `DRAW_GUIDE` even when Token Saver is ON (fixes SVG fallback when asking to illustrate or point on screen).
  - Fixed missing spoken captions during live wake & Groq Cloud STT (`voice_caption` event in `sidekick.mjs` → `host.js`).
  - Added early 0.85s continuous-speech wake probe in `voice-win/src/main.rs` + expanded Jarvis phonetic aliases & greetings in `wake.rs`.
  - Fixed Edge fast-path & speed: wake-prefix stripping in `jarvis_fastpath.mjs`, direct Edge tab open + window focus + `waitTabReady` in `background.js`, instant `scrollIntoView` in `content.js`, and 110ms glide wait in `jarvis_browser_tools.mjs`.
  - Upgraded `LOOK_STYLE.jarvis` to witty, playfully sarcastic, expressive Tony-Stark-meets-best-mate persona with occasional dark humor and thorough interactive explanations.

### Pending (Windows 11 Verification)
1. Apply `pradip-jarvis-v2-1-hotfix.patch` on Pradip's Windows 11 fork (`pradip8848-s/Roamies`, branch `jarvis/dev`), push & run GitHub Actions Build `#6`, install `.exe`, and reload `extensions\jarvis-edge` in `edge://extensions`.
2. Verify live: on-screen illustrating/pointing, always-visible spoken captions, instant voice & Esc interruption, 1st-try `"Hey Jarvis"`, fast YouTube/Edge control, and witty personality.

---

## Handoff Notes for Next Model / Session
- **Repo path:** `/home/antigravity/Roamies` (branch `jarvis/dev`)
- **Parakeet model:** `/home/antigravity/models/parakeet`
- **ONNX Runtime:** `/home/antigravity/Roamies/showcase/tauri/src-tauri/onnxruntime/libonnxruntime.so`
- **Wake corpus (168 WAVs):** `/tmp/wake-corpus` (regenerable with `showcase/tauri/src-tauri/voice-win/tests/corpus/make_corpus.sh`)
- **Run tests:**
  - Sidecar: `cd /home/antigravity/Roamies/showcase/tauri/sidecar && npm test`
  - Voice Rust tests: `cd /home/antigravity/Roamies/showcase/tauri/src-tauri/voice-win && cargo test --release`
  - Hands Rust tests: `cd /home/antigravity/Roamies/showcase/tauri/src-tauri/hands-win && cargo test`
  - End-to-end wake benchmark: `python3 /home/antigravity/Roamies/showcase/tauri/src-tauri/voice-win/tests/corpus/bench_wake.py`
- **Untracked files right now:** `PROJECT_CONTEXT.md`, `ROADMAP.md`, `PROGRESS.md`, `CHANGELOG.md`, and `showcase/tauri/src-tauri/voice-win/tests/corpus/` (commit docs + tests cleanly once Phase 1 fixes are verified; keep `/tmp/wake-corpus` and `~/models/` out of git).
