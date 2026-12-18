# AGENTS.md — Pradip JARVIS Engineering Contract

Read this file before planning or editing any code in `Pradip-JARVIS` (`pradip8848-s/Roamies`, branch `jarvis/dev`).

## 1. Mission & Zero-Bloat Rule
- **Product:** Pradip JARVIS — a fast, ultra-intelligent, low-RAM, native Windows 11 multi-monitor AI assistant.
- **No bloatware:** Do NOT add gimmicky utilities, redundant UI panels, unrequested widgets, or heavy background daemons. Every change must directly improve **intelligence, deep screen understanding, voice/barge-in reliability, smooth animations/illustrations, or RAM/latency efficiency**.
- **Preserve 100% of existing working features:** Keep all 14 separated Control Center sidebar sections, multi-monitor overlays, hotkeys, Edge extension bridge, and user data in `C:\Users\pccha\Roamies\Data`.

## 2. Target Hardware & OS Constraints
- **Machine:** Windows 11 Pro, Intel Core Ultra 5 125H, **15.4 GB RAM** (~4 GB typical free headroom), Intel Arc iGPU.
- **Monitors:** 3-monitor mixed-DPI layout (`DISPLAY3` -3840, `DISPLAY1` -1920, `DISPLAY2` 0). Never assume single-monitor coordinates or 100% DPI scaling (`1.0`). Always convert logical points to physical pixels properly (`pt_to_px` / `boundsPx`).
- **Idle RAM discipline:** Never keep heavy local LLMs pinned in RAM forever; never leave `requestAnimationFrame` loops running when overlays are idle/settled; never use `ctx.shadowBlur` in hot animation draw paths.

## 3. Hard Guardrails (Non-Negotiable)
1. **Zero Lockfile / Workflow Edits:** Do NOT modify `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, or `.github/workflows/*` unless explicitly instructed in the prompt. Zero new Cargo crates and zero new npm packages.
2. **Sacred Rule 4 (Fail-Closed Privacy & Banking Firewall):**
   - Never automate, screenshot, read DOM/clipboard, or open Australian banking (`commbank.com.au`, `netbank.com.au`, `anz.com.au`, `westpac.com.au`, `nab.com.au`, etc.), `my.gov.au`, `ato.gov.au`, or password vaults on automation's behalf.
   - Always redact secrets, OTPs, API keys, and card numbers before any cloud LLM call.
   - Sensitive content must stay local or fail closed — never silently fall back to a cloud model.
3. **PowerShell 5.1 Compatibility:** All PowerShell commands written for the user or scripts must work in Windows PowerShell 5.1 (use `;`, NEVER `&&`).
4. **Surgical Edits Only:** Change only the files required for the active wave. Do not reformat unrelated code or delete comments/tests.

## 4. Mandatory Local Verification Before Finishing Any Wave
Run these checks locally on Windows and report exact pass/fail output before concluding:
1. **Sidecar syntax & unit tests (Node 24):**
   ```powershell
   cd showcase\tauri\sidecar; npm test
   ```
2. **Sidecar bundle check (`esbuild`):**
   ```powershell
   cd showcase\tauri\sidecar; bash ./bundle.sh; node --check dist/sidekick.mjs; node --check dist/agentrun.mjs
   ```
3. **Rust compile & test gates (all 3 crates, `--locked`):**
   ```powershell
   cargo test --locked --manifest-path showcase\tauri\src-tauri\voice-win\Cargo.toml
   cargo test --locked --manifest-path showcase\tauri\src-tauri\hands-win\Cargo.toml
   cargo test --locked --manifest-path showcase\tauri\src-tauri\Cargo.toml
   ```
4. **Diff hygiene check:**
   ```powershell
   git status -s; git diff --stat
   ```
   Confirm zero unintended edits to lockfiles or workflows.
