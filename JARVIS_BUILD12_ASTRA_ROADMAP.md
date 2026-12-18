# Pradip JARVIS — Build #12 Master Roadmap (Codex GPT-6.3 Astra)

**Repo:** `C:\Users\pccha\Pradip-JARVIS` (`pradip8848-s/Roamies`, branch `jarvis/dev`, base `f6d866a` / Build #11.1)  
**Design Philosophy:** Zero bloatware. Maximum intelligence, rock-solid wake-only voice, deep multi-monitor screen understanding, silky-smooth animations/illustrations, and strict RAM discipline on 15.4 GB RAM.  
**Execution Model:** Run **1 Wave per Codex session** (`codex -m gpt-6.3-astra`, **Medium** effort, **Standard** speed) so every wave stays comfortably inside ChatGPT Plus 5-hour limits and passes all local Windows tests before moving to the next wave.

---

## Wave 1 — Bulletproof Wake-Only Voice & Zero-False-Interrupt Polish

**Goal:** JARVIS speaks smoothly across all 3 monitors, NEVER stops talking from background noise, fan hum, TV, or its own speaker bleed, and interrupts cleanly in <300ms **only** when Pradip says **"Jarvis"** / **"Hey Jarvis"**.

### Exact Files to Touch (3–4 files)
- `showcase/tauri/src-tauri/voice-win/src/main.rs`
- `showcase/tauri/sidecar/sidekick.mjs`
- `showcase/tauri/sidecar/test/jarvis_v2_core_stt.test.mjs`

### Concrete Tasks
1. **Lock `bargeInMode: 'wake'` as the default & verify persistence (`sidekick.mjs:905-908, 3317, 3462, 4887`):**
   - Ensure fresh installs, restarts, and Safe Mode Resets always default to `bargeInMode: 'wake'` (never silently reverting to `'voice'`).
   - Verify `voice_barge_in` (`sidekick.mjs:3604`) ignores non-wake triggers whenever `bargeInMode === 'wake'`.
2. **Eliminate false barge-in from speaker bleed & background noise (`voice-win/src/main.rs:169-185, 870-975`):**
   - During `Phase::Speaking` with `BargeInMode::Wake`:
     - Require AEC echo-cancelled frame + Silero VAD speech confirmation + OpenWakeWord / Parakeet wake confirmation (and `VoiceProfile` speaker similarity when enrolled) before emitting `voice_barge_in`.
     - Enforce `REVERB_SETTLE` guard right after TTS starts/stops so speaker echo tails never trigger false wakes or false barge-in.
     - Add brief 2-frame / confidence hysteresis on wake barge-in during `Speaking` so single-frame noise spikes (claps, desk bumps, room chatter) are rejected.
3. **Guarantee zero speech lockups & clean <300ms interrupt:**
   - When genuine `"Jarvis"` / `"Hey Jarvis"` barge-in fires during `Speaking`, immediately stop SAPI / Paid TTS audio, transition `voiceFsm` cleanly to `CAPTURE` with a new turn ID, and never leave `wake_hold` stuck `true`.
4. **Unit tests:**
   - Add Rust tests in `voice-win/src/main.rs` verifying: (a) background noise / non-wake speech during `Phase::Speaking` in `Wake` mode does NOT interrupt, (b) genuine wake trigger during `Speaking` DOES interrupt and transition cleanly.
   - Add Node test in `jarvis_v2_core_stt.test.mjs` verifying `bargeInMode: 'wake'` ignores `trigger: 'voice'` events.

### Acceptance Criteria
- `cargo test --locked --manifest-path showcase\tauri\src-tauri\voice-win\Cargo.toml` passes 100% with 0 warnings.
- `npm test` passes 100%.

---

## Wave 2 — Deep, Polished Multi-Monitor Screen Understanding

**Goal:** JARVIS understands **everything on screen deeply and accurately** (active app, UI elements, text, browser page structure, and visuals across all 3 mixed-DPI monitors) — fast, without spamming heavy screenshots or leaking private/banking content.

### Exact Files to Touch (3–4 files)
- `showcase/tauri/sidecar/tools.mjs`
- `showcase/tauri/sidecar/sidekick.mjs`
- `showcase/tauri/sidecar/jarvis_browser_tools.mjs`
- `showcase/tauri/sidecar/test/jarvis_build10.test.mjs` (or new `test/jarvis_build12_screen.test.mjs`)

### Concrete Tasks
1. **Unified Layered Screen Inspection (`tools.mjs:504-650`, `sidekick.mjs:1345, 2285`):**
   - Upgrade `read_window` / screen-awareness output so JARVIS gets a crisp, structured snapshot in one call:
     1. **Window & Monitor Identity:** Active app, title, monitor ID/index, logical + physical bounds, and active URL (if browser).
     2. **Structured UIA Tree + WinRT OCR Fusion:** Merge interactive controls (buttons, inputs, tabs, menus with fresh IDs) AND visible non-UIA text (OCR) in reading order, deduplicating overlapping labels so the LLM sees the full page cleanly without token bloat.
     3. **Edge DOM Fast-Bridge:** When Microsoft Edge is frontmost and the Edge extension is connected, enrich screen context with compact interactive DOM refs + page summary automatically (zero extra screenshot round-trip needed for web pages).
     4. **Smart Visual Escalation:** Only trigger `take_screenshot` (targeted to the active window or specific monitor, NOT all 3 monitors at once) when the user asks about visual layout/images/charts/canvas or when UIA + OCR return sparse text.
2. **Sacred Rule 4 Screen Privacy Guard:**
   - Before returning any screen text, DOM, or screenshot to a cloud model, run the existing banking/myGov/vault window & host check + secret/OTP redaction (`jarvis_fastpath.mjs` / `safety.mjs`). Block protected windows cleanly with a clear user-facing explanation.
3. **Stale-ID & Focus Resilience:**
   - Ensure `read_window` caches `(hwnd, monitorId, timestamp)` cleanly and refreshes automatically if the foreground window changed since the last read.

### Acceptance Criteria
- Asking *"What's on my screen right now?"* or *"Explain the error in this window"* returns rich, accurate context in **1 tool call** instead of 3–4 back-and-forth calls.
- Protected banking/myGov windows are strictly blocked from capture/cloud transmission.
- `npm test` + `hands-win` `cargo test --locked` pass 100%.

---

## Wave 3 — Smarter Brain, Dynamic Tool Filtering & Real 15.4 GB RAM Management

**Goal:** Faster replies, sharper local & cloud reasoning, ~50–70% less wasted tool-schema token overhead, automatic local LLM RAM unloading, and real measured RAM benchmarks.

### Exact Files to Touch (4 files)
- `showcase/tauri/sidecar/sidekick.mjs`
- `showcase/tauri/sidecar/jarvis_router.mjs`
- `showcase/tauri/sidecar/tools.mjs`
- `Measure-JarvisBaseline.ps1` (if present in repo, or create under `scripts/Measure-JarvisBaseline.ps1`)

### Concrete Tasks
1. **Dynamic Intent Tool Filtering (`sidekick.mjs`, `tools.mjs`):**
   - Partition tools into compact groups:
     - `core` (always attached: `open`, `read_window`, `remember_commitment`, `show_list`, `draw`)
     - `desktop_act` (`act_in_app`, `window_control`, `pointer_drag`, `take_screenshot`, `list_windows`)
     - `edge` (`edge_list_tabs`, `edge_manage_tabs`, `edge_read_page`, `edge_act`, `edge_media`, `edge_workflow`, `edge_screenshot`, `edge_history_bookmarks`)
     - `files_shell` (`read_file`, `write_file`, `list_files`, `search_files`, `run_command`)
     - `skills_jobs_mcp` (`schedule_job`, `list_jobs`, `use_skill`, `install_skill`, MCP connection tools)
   - Write a fast (<2ms, $0) deterministic intent classifier that attaches `core` + only the 1–2 relevant groups for the current turn (falling back to full toolset only on ambiguous multi-domain prompts).
   - Respect provider capability metadata (e.g., don't attach vision/screenshot tools to text-only local models).
2. **Local LLM Auto-Unload & 15.4 GB RAM Guard (`jarvis_router.mjs`, `sidekick.mjs`):**
   - Add an idle unload timer (default **4 minutes** after last local LLM turn) that sends `keep_alive: 0` to Ollama (or unloads via LM Studio API when supported) to free 2.5–4.5 GB RAM automatically.
   - Add a lightweight free-RAM check (`os.freemem()`): if free RAM drops below **2.2 GB**, prefer lightweight/cloud-redacted or fast-path routing rather than loading a heavy 7B local model that would thrash Windows pagefile.
3. **Process-Tree-Scoped Benchmark Script (`scripts/Measure-JarvisBaseline.ps1`):**
   - Fix process filtering so it measures **only** the `roamies` / `Pradip JARVIS` process tree (parent Tauri app + child `msedgewebview2`, `node`, `roamies-voice`, `roamies-hands`) — never unrelated VS Code or Windows Widgets processes.
   - Output clean Private MB + WorkingSet MB + CPU% summary for Idle, Speaking, and Active states.

### Acceptance Criteria
- Unit tests verify intent filtering selects <=14 tools for focused queries (e.g., Edge query excludes shell/file tools; file query excludes Edge tools) and preserves full fallback for complex queries.
- Unit tests verify idle local-LLM unload timer triggers cleanly and cancels on new turns.
- `npm test` and `esbuild` bundle pass 100%.

---

## Wave 4 — Silky-Smooth Animations, Illustrations & Zero-Idle-Lag Overlay Polish

**Goal:** Crisp, responsive Mark-85 orb animations, smooth screen illustrations (`draw` cards, arrows, 3D visuals, highlights), and visible robot-head cursor with **zero lag on Intel Arc iGPU** and **0% idle GPU/rAF drain**.

### Exact Files to Touch (4 files)
- `showcase/roamies/pen.js`
- `showcase/roamies/ink.js`
- `showcase/roamies/jarvis-holo.js`
- `showcase/roamies/host.js`

### Concrete Tasks
1. **Reclaim Idle Canvas RAM Across All 3 Monitors (`pen.js`, `ink.js`):**
   - When `pen.js` has no active strokes/cursor trail and settles to idle, shrink/free the full-screen backing canvas (`canvas.width = 0; canvas.height = 0;`) and re-allocate lazily on next draw — reclaims ~30–100 MB across 3 monitors immediately.
   - Cap `ink.js` offscreen glyph/emoji/image caches with a bounded LRU limit (e.g., max 256 glyphs, max 32 images) so long sessions never leak WebView2 memory.
   - Ensure `world.js` remains strictly lazy-loaded only when a map card is actually drawn.
2. **Strict 0-rAF Settled Governor (`jarvis-holo.js`, `ink.js`, `pen.js`, `host.js`):**
   - Audit every `requestAnimationFrame` call across all 4 files: when the orb is in quiet standby and no card/stroke/cursor is animating, **zero** rAF loops may run (or throttle passive idle breathing cleanly to <=15–20 FPS only while visible, and **0 FPS** when hidden/occluded).
   - Verify **zero `shadowBlur`** or expensive CSS `filter: blur()` calls inside any frame-by-frame draw path (keep layered additive gradients/strokes).
3. **Polish Illustration & Cursor Transitions (`ink.js`, `jarvis-holo.js`, `host.js`):**
   - Smooth spring/ease-out entry and exit for illustration cards, callout arrows, and highlights so nothing pops abruptly or clips outside mixed-DPI monitor bounds.
   - Ensure `jarvis-holo.js` audio-reactive FFT orb responds smoothly to live TTS audio without jitter or alpha leaks across state transitions (`idle -> listening -> thinking -> speaking -> idle`).

### Acceptance Criteria
- `node --check` passes on all modified overlay `.js` files.
- `npm test` (including `draw`, `ink`, `host`, `jarvis_build10` tests) passes 100%.
- Zero active rAF loops when overlays are hidden/settled; smooth 60 FPS animations on Intel Arc iGPU during active draw/orb motion.

---

## Copy-Paste Prompts for Codex GPT-6.3 Astra

Start Codex in your repo (`cd C:\Users\pccha\Pradip-JARVIS; codex -m gpt-6.3-astra`), keep **Medium** effort and **Standard** speed, and run **one wave at a time**:

### Wave 1 Prompt
> Read `AGENTS.md` and `JARVIS_BUILD12_ASTRA_ROADMAP.md` (Wave 1 only). Implement Wave 1 (Bulletproof Wake-Only Voice & Zero-False-Interrupt Polish) strictly following all guardrails (zero lockfile/workflow edits). Run `cargo test --locked --manifest-path showcase\tauri\src-tauri\voice-win\Cargo.toml` and `cd showcase\tauri\sidecar; npm test`, then report `git diff --stat` and exact test results.

### Wave 2 Prompt
> Read `AGENTS.md` and `JARVIS_BUILD12_ASTRA_ROADMAP.md` (Wave 2 only). Implement Wave 2 (Deep, Polished Multi-Monitor Screen Understanding with Sacred Rule 4 privacy guard) without touching lockfiles or workflows. Run `npm test` and `cargo test --locked --manifest-path showcase\tauri\src-tauri\hands-win\Cargo.toml`, then report `git diff --stat` and exact test results.

### Wave 3 Prompt
> Read `AGENTS.md` and `JARVIS_BUILD12_ASTRA_ROADMAP.md` (Wave 3 only). Implement Wave 3 (Dynamic Intent Tool Filtering, Local LLM Auto-Unload / RAM Guard, and process-tree-scoped `scripts/Measure-JarvisBaseline.ps1`). Run `npm test` and `bash ./bundle.sh` inside `showcase\tauri\sidecar`, then report `git diff --stat` and exact test results.

### Wave 4 Prompt
> Read `AGENTS.md` and `JARVIS_BUILD12_ASTRA_ROADMAP.md` (Wave 4 only). Implement Wave 4 (Silky-Smooth Animations, Illustrations, Idle Canvas RAM Reclaim & 0-rAF Settled Polish) across `pen.js`, `ink.js`, `jarvis-holo.js`, and `host.js`. Run `node --check` on all edited overlay files and `npm test`, then report `git diff --stat` and exact test results.
