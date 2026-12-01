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
- **High-DPI Iron Man Holographic Renderer (`showcase/roamies/jarvis-holo.js`):** Replaces the coarse 4px pixel-matrix look for `jarvis` with razor-sharp anti-aliased 3D geodesic optics, 48-ray voice-reactive radial spectrum, Arc-Reactor plasma core, and high-DPI targeting reticle cursor-pet with velocity plasma trail and trail-aware bounds.
- **Fixed-Monitor Full-Screen Workplace Command Center HUD (`showcase/hud/`):** Triggered by `"Jarvis, setup my workplace"` (or `"on monitor 1/2/3"` / tray menu), featuring a toggleable Iron Man Tactical Bust + Arc Reactor / 3D Neural Core, live Australia/Sydney clock & weather, real Windows CPU/GPU/RAM/Disk/Network/Battery telemetry (`sidecar/jarvis_telemetry.mjs`), quick launchers, KOI/AUD Finance/Memory drawer, media keys, and confirmation-gated Workstation Lock.
- **Seamless 3-Monitor Holographic Cursor-Pet Roaming (`src-tauri/src/main.rs`, `showcase/roamies/host.js`):** Real-time multi-monitor cursor handoff (`should_follow_screen`, `follow_sidekick_smooth`, `__roamieScreenFollow`) so the floating JARVIS companion glides across all 3 displays without hiding or flickering.
- **Microsoft Edge Command Bridge Extension (`extensions/jarvis-edge/`, `sidecar/jarvis_browser_bridge.mjs`, `sidecar/jarvis_browser_tools.mjs`):** Manifest V3 Edge extension with authenticated `127.0.0.1` WebSocket bridge, MV3 `chrome.alarms` + 20s heartbeat keepalive, multi-monitor tabs & tab groups, semantic DOM/Shadow-DOM reader, React-safe form automation, HTML5 media control, history/bookmarks/downloads, glowing cyan targeting reticle, native Edge Side Panel HUD with instant Kill Switch, hardcoded zero-access password/OTP/card firewall, fast-path browser voice shortcuts, tray token copy, and live Workplace HUD `EDGE LINK` badge.

### Fixed (Phase 1)
- Re-sync `voiceConfig()`, `micPick()`, and `wake_hold` on `voice_ready` in `sidecar/sidekick.mjs` so `roamies-voice` restarts never silently disable wake-word listening.
- Default `wakeName` to `"Jarvis"` when the `jarvis` look is selected (`sidecar/wakename.mjs`, `sidecar/sidekick.mjs`).
- Reset `utter` in `voice-win/src/main.rs` (`tick_wake`) once `WAKE_LONGEST` elapses after a non-wake read, preventing continuous noise or prior speech from locking out `"Hey Jarvis"`.
