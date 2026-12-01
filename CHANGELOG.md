# CHANGELOG.md — JARVIS (Fork of Roamies)

All notable changes to the JARVIS personal AI assistant fork of [Roamies](https://github.com/KenKaiii/Roamies) (AGPL-3.0) are documented here.

## [Unreleased] — `jarvis/dev` (based on Roamies v0.1.54 @ `a8f7211`)

### Added
- Project documentation and handoff files: `PROJECT_CONTEXT.md`, `ROADMAP.md`, `PROGRESS.md`, `CHANGELOG.md`.
- Reproducible multi-voice Piper TTS wake-word test corpus generator and end-to-end benchmark harness under `showcase/tauri/src-tauri/voice-win/tests/corpus/` (`phrases.txt`, `make_corpus.sh`, `bench_wake.py`).
- Configurable microphone sensitivity (`sensitivity`) and listening timeouts (`timeouts`) in `voice-win`, forwarded from `sidecar/sidekick.mjs` through `src-tauri/src/main.rs`.
- Explicit `wake_state` telemetry (`listening`, `paused`, `off`, `mic_denied`, `backoff`) emitted by `voice-win` and forwarded to overlays and sidecar via `src-tauri/src/voice.rs`.
- `"ok"` / `"okay"` greetings in `voice-win/src/wake.rs` (e.g., `"Okay Jarvis"`).
- Free 100% offline Windows SAPI voice synthesis (`sidecar/jarvis_sapi.mjs`) so JARVIS speaks replies for \$0 without requiring a paid Fish Audio or Gemini TTS key.
- Sub-second local fast-path commands (`sidecar/jarvis_fastpath.mjs`) for Sydney time/date, quick app/URL opens (Edge, Word, Excel, PowerPoint, Moodle, Gmail, Outlook, Drive), and Windows volume/media controls (~0.1s, offline, \$0 LLM cost).
- Sensitive output redactor (`redactSensitiveOutput`) scrubbing API keys, JWTs, OTP verification codes, and 16-digit card numbers from tool logs.

### Fixed (Phase 1)
- Re-sync `voiceConfig()`, `micPick()`, and `wake_hold` on `voice_ready` in `sidecar/sidekick.mjs` so `roamies-voice` restarts never silently disable wake-word listening.
- Default `wakeName` to `"Jarvis"` when the `jarvis` look is selected (`sidecar/wakename.mjs`, `sidecar/sidekick.mjs`).
- Reset `utter` in `voice-win/src/main.rs` (`tick_wake`) once `WAKE_LONGEST` elapses after a non-wake read, preventing continuous noise or prior speech from locking out `"Hey Jarvis"`.
