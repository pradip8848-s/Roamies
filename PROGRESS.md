# PROGRESS.md — JARVIS Development Log

> Updated continuously after every milestone so any developer or coding agent can resume immediately.

## Current Status Summary
- **Active Phase:** Phase 1 — Repository Audit, Baseline Build & Hands-Free Wake-Word Reliability
- **Active Branch:** `jarvis/dev` (base: `main` @ `a8f7211`, Roamies `v0.1.54`)
- **Last Updated:** 2026-12-01 (UTC)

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
- [x] Verified full sidecar test suite (`npm test`: **exit 0**, all existing + 4 new JARVIS test suites passed) and production sidecar bundle (`npm run build`: **exit 0**).

### Blocked (Requires User Action / Windows Environment)
- **Windows 11 `.exe` (NSIS) installer build:** This development VM runs Linux (Ubuntu 24.04). Compiling the Windows installer (`x86_64-pc-windows-msvc` + NSIS) requires pushing `jarvis/dev` to Pradip's GitHub fork to run `.github/workflows/release.yml` on `windows-latest`, OR running `cd showcase/tauri && ./build.sh` on Windows 11 with Rust + Node 22 + MSVC Build Tools.
- **Live OAuth sign-in (Gmail / Outlook / Google Drive / Moodle):** Requires Pradip's own Google/Microsoft OAuth 2.0 Client IDs in `.env` and interactive browser sign-in on Windows 11 (never hardcoded or bypassed).

### Pending (Optional Polish & Windows Verification)
1. Push `jarvis/dev` to Pradip's GitHub fork and run the `windows-latest` GitHub Actions workflow to produce the Windows 11 NSIS installer.
2. Add interactive OAuth loopback login UI + dedicated Memory / Finance / Accounts dashboard tabs in `showcase/panel/panel.js` (Phase 7 UI polish).
3. Test live WASAPI microphone + wake word + hands-win automation on Pradip's Windows 11 PC.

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
