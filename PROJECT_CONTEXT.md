# PROJECT_CONTEXT.md — JARVIS (Personal AI Desktop Assistant)

> **Purpose:** Single-source context & handoff document so any developer or coding agent can resume the JARVIS project immediately without losing context.

## 1. Project Identity & Origin
- **Base repository:** `https://github.com/KenKaiii/Roamies` (cloned at `/home/antigravity/Roamies`)
- **Upstream base commit:** `a8f7211` (`v0.1.54`, 2026-12-01; user's installed Windows version is `v0.1.53` at `8f0adaa`)
- **Active development branch:** `jarvis/dev` (branched from `main` at `a8f7211`)
- **Licence:** **GNU Affero General Public License v3.0 (AGPL-3.0-only)** (`LICENSE`).
  - **Obligations:** Must preserve copyright/licence notices, keep `LICENSE` and `THIRD_PARTY_NOTICES.md`, document modifications, and distribute source under AGPL-3.0 if binaries or network-accessible builds are redistributed.
  - **Speech model licence:** NVIDIA Parakeet TDT 0.6B v3 int8 ONNX (`istupakov/parakeet-tdt-0.6b-v3-onnx`) under **CC BY 4.0**.
  - **Trademark note:** Keep personal JARVIS build clearly non-affiliated with Marvel/Disney per upstream `README.md`.

## 2. User Context (Sydney, Australia)
- **Location / Timezone / Currency:** Sydney, Australia (`Australia/Sydney`), `AUD` default.
- **Target OS:** Windows 11 (`x86_64-pc-windows-msvc`).
- **University:** Bachelor of Information Technology at King's Own Institute (KOI).
  - Current subjects:
    - `ICT201` — Computer Organisation and Architecture
    - `ICT274` — E-Commerce
    - `ICT301` — Information Technology Project 1 (Group project leader: membership comparison dashboard for **AI Governance Australia**)
    - `ICT303` — Professional Ethics in Computing
- **Work:** Chef + cleaning work (shift scheduling & personal finance tracking).
- **Languages:** English (primary) and Nepali (where technically feasible — note Parakeet TDT 0.6B v3 is English/European languages only; Nepali STT requires Whisper/cloud fallback in a later phase).

## 3. Repository Architecture (Roamies v0.1.54)
| Component | Path | Tech Stack | Role |
|---|---|---|---|
| **Tauri 2 Desktop Shell** | `showcase/tauri/src-tauri/` | Rust, Tauri 2, `global-hotkey` | Overlay window, panel window, system tray, autostart (`open_at_login`), spawns sidecar + voice helper |
| **Voice Helper (Win/Linux)** | `showcase/tauri/src-tauri/voice-win/` | Rust, `cpal` (WASAPI/ALSA), `parakeet-rs` + ONNX Runtime (`load-dynamic`) | Local mic capture, global talk chord, local Parakeet TDT 0.6B v3 STT, local wake-word detection (`src/wake.rs`), screen-circle ink (`src/ink.rs`) |
| **Windows Desktop Helper** | `showcase/tauri/src-tauri/hands-win/` | Rust, Win32, UI Automation, Windows OCR | Window listing/control, reading windows, clicking/typing/scrolling, `HANDS_OFF` safety list |
| **Agent Sidecar** | `showcase/tauri/sidecar/` | Node.js >=22 (ESM), `@kenkaiiii/gg-*`, `@anthropic-ai/claude-agent-sdk`, `zod` | LLM orchestration, tools (`tools.mjs`), safety policy (`safety.mjs`), memory (`store.mjs`), live conversation (`live.mjs`), MCP (`mcp.mjs`), TTS (`speaker.mjs`), jobs (`jobs.mjs`), briefing (`brief.mjs`), usage (`usage.mjs`) |
| **Overlay / Panel / Onboarding UI** | `showcase/roamies/`, `showcase/panel/`, `showcase/onboarding/` | Vanilla JS / HTML / CSS | Animated avatar (including built-in `jarvis` glowing sphere look), HUD reticle, settings panel, onboarding |
| **CI / Release** | `.github/workflows/ci.yml`, `release.yml` | GitHub Actions (`ubuntu`, `macos`, `windows-latest`) | Builds unsigned Windows NSIS installer (`x86_64-pc-windows-msvc`), runs sidecar & Rust tests |

## 4. Capability Audit (What Exists vs. Partial vs. Missing)
| Requirement | Status | Existing Implementation | Gaps for JARVIS |
|---|---|---|---|
| **Hands-free wake word ("Hey Jarvis")** | **PARTIAL** | `voice-win/src/wake.rs`, `voice-win/src/main.rs`, `sidecar/wakename.mjs`, `sidecar/live.mjs` | 6 concrete reliability bugs found (see Section 5); no configurable mic sensitivity/timeout; no voice barge-in while speaking; JARVIS look doesn't default wake name to `Jarvis`; Parakeet doesn't support Nepali |
| **JARVIS look & visual states** | **EXISTS (PARTIAL)** | `sidecar/sidekick.mjs` (`look: 'jarvis'`), `showcase/roamies/` | Built-in glowing sphere + HUD reticle exists; needs explicit wake-listening / sleeping / mic-error indicators & dashboard panels (Phase 7) |
| **Windows system tray & autostart** | **EXISTS** | `src-tauri/src/main.rs` (`TrayIconBuilder`, `open_at_login`), `sidecar/wintray.mjs` | Works; verify autostart & tray promotion in Phase 2 |
| **AI providers & usage tracking** | **EXISTS (PARTIAL)** | `sidecar/providers.mjs`, `local.mjs` (Ollama, LM Studio, custom), `usage.mjs`, `limits.mjs`, `secrets.mjs` (Win DPAPI) | Supports OpenAI, Anthropic, Gemini, Ollama & custom servers; `usage.mjs` tracks tokens/timings, needs configurable spending limits & cost dashboard |
| **Persistent personal memory** | **PARTIAL** | `sidecar/store.mjs` (`~/Roamies/Data/memory.json` — flat atomic JSON, commitments & facts) | Needs structured 12-category SQLite/encrypted local store, confirmed-vs-assumed tagging, inspect/edit/export/delete UI, natural updates of Sydney/KOI/work context |
| **Windows desktop control & safety** | **EXISTS (PARTIAL)** | `hands-win/`, `sidecar/tools.mjs`, `sidecar/safety.mjs`, `Esc` global stop | Strong safety model (`SAFE`/`ASK`/`BLOCK`, `HANDS_OFF`, secret path blocks); needs Edge/browser structured automation & explicit emergency-stop UX |
| **Scheduled jobs & morning briefing** | **EXISTS (PARTIAL)** | `sidecar/jobs.mjs` (`jobs.json`), `sidecar/brief.mjs` | Works for reminders + Todoist; needs Google/Outlook calendar & email summary integration |
| **MCP connections** | **EXISTS** | `sidecar/mcp.mjs` (`mcp.json`, `@roamies-secret` in DPAPI/keychain, `McpToolGuard`) | Can connect MCP servers, but dedicated OAuth 2.0 Gmail/Outlook/Google Drive integrations with draft-then-approve & prompt-injection isolation are needed |
| **Gmail / Outlook / Google Drive** | **MISSING** | None built-in | Phase 3: official OAuth 2.0 APIs, read-only default, explicit approval before sending, DPAPI token storage |
| **Moodle & Academic Docs (DOCX/PDF/XLSX/PPTX)** | **MISSING** | Only text `write_file` | Phase 4: Moodle API / authenticated session reader + KOI-formatted DOCX/PDF/XLSX/PPTX generator with Harvard referencing |
| **Personal Finance (AUD)** | **MISSING** | None | Phase 6: local SQLite ledger, household splitting, repayments, bills, goals (never autonomous transfers) |
| **TTS (Spoken replies)** | **EXISTS (PARTIAL)** | `sidecar/speaker.mjs` (Fish Audio, Gemini, local VoiceStudio) | Requires Fish Audio or Gemini API key, or VoiceStudio; no built-in Windows SAPI/Edge-free fallback yet |

## 5. Phase 1 Root-Cause Findings: Why "Hey Jarvis" Fails / Requires Manual Interaction on Windows 11
1. **Voice helper restart drops wake settings (`src-tauri/src/voice.rs:101-105`, `sidecar/sidekick.mjs:2484`):** If `roamies-voice` restarts, `onVoice` on `voice_ready` only sends `micPick()` and NEVER re-sends `voiceConfig()` (`wake`, `wakeName`, `mute`, `sound`, `lang`). Wake word silently turns off (`wake_on = false`).
2. **JARVIS look does not set `wakeName` (`sidecar/sidekick.mjs:138, 167, 2775-2782`):** Selecting the JARVIS look leaves `config.wakeName` at default `""` (`"Roamies"`), so `"Hey Jarvis"` is never matched unless manually renamed in *Listening → Wake word name*.
3. **`tick_wake` utterance lock-out (`voice-win/src/main.rs:783-810`):** After any sound triggers `self.utter` and gets transcribed (`self.utter_read = true`), `self.utter` is ONLY cleared when `quiet` (`0.7s` continuous silence) occurs. Any intermittent background noise, fan spike, or speaking `"Hey Jarvis"` right after another sound leaves `utter_read = true`, permanently dropping `"Hey Jarvis"` without ever transcribing it.
4. **Rigid `NoiseFloor` threshold (`voice-win/src/main.rs:179-203`):** Hardcoded `ABOVE = 0.25` (10 dB) and `VOICE = 0.2` with no configurable sensitivity. Quiet Windows laptop/headset mics or rooms with steady fan/AC noise fail to cross `floor + 0.25`, so `self.utter` never opens.
5. **No wake status telemetry (`voice-win/src/main.rs:727-767`):** Mic permission denials or WASAPI stream errors during `Phase::Wake` back off silently (5s → 30s → 2m → 10m) with no UI state emitted, leaving the user unaware wake listening is inactive.
6. **No voice barge-in while speaking (`sidecar/sidekick.mjs:1454-1459`, `voice-win/src/main.rs:716-724`):** `holdWake(true)` closes the mic completely while answering/speaking, preventing voice interruption (only Esc or Ctrl+Alt works). Also verify `reply_said` always releases `wakeHeld` when in text-only reply mode.

## 6. Local Dev Environment (This Linux VM)
- **Repo:** `/home/antigravity/Roamies` (branch `jarvis/dev`)
- **Node:** `v22.23.5`, sidecar deps installed (`showcase/tauri/sidecar/node_modules`)
- **Rust:** `cargo 1.100.0`, `libasound2-dev` + `sox` installed
- **Parakeet STT model:** `~/models/parakeet/` (verified SHA-256)
- **ONNX Runtime:** `/home/antigravity/Roamies/showcase/tauri/src-tauri/onnxruntime/libonnxruntime.so` (`1.31.0`)
- **Piper TTS test voices:** `~/models/piper/` (6 en_US / en_GB voices) + `~/venvs/tts/bin/piper`
- **Generated wake test corpus:** `/tmp/wake-corpus/` (168 WAV files: 14 phrases × 6 voices × clean & noisy)
- **Corpus scripts:** `showcase/tauri/src-tauri/voice-win/tests/corpus/{phrases.txt,make_corpus.sh,bench_wake.py}`
