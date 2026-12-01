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
- [x] Verified full sidecar test suite: **`npm test` — PASS (exit 0)** and rebuilt release `roamies-voice` binary cleanly.
- [x] Created and updated project documentation: `PROJECT_CONTEXT.md`, `ROADMAP.md`, `PROGRESS.md`, `CHANGELOG.md`.

### In Progress
- [ ] Phase 1 wrap-up: commit milestone on `jarvis/dev`; optional noisy-corpus wake benchmark & UI controls for mic sensitivity/timeouts before starting Phase 2.

### Blocked
- None currently. (Note: Windows-only GUI/WASAPI verification and NSIS installer build will run via GitHub Actions `windows-latest` or on the user's Windows 11 PC; Linux VM tests all shared Rust/Node logic and real Parakeet STT end-to-end.)

### Pending (Next Immediate Steps for Phase 1 → Phase 2)
1. Run noisy-corpus wake check against updated `roamies-voice` and wire sensitivity/timeout UI controls in `showcase/panel/panel.js` + `wake_state` indicator in `showcase/roamies/`.
2. Begin Phase 2: persistent 12-category encrypted SQLite memory (`memory.db`), Sydney/KOI/work context profile, and Windows startup verification.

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
