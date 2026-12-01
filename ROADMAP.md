# ROADMAP.md — JARVIS Implementation Roadmap

Each phase has measurable acceptance criteria, automated tests, and documented results in `PROGRESS.md` before advancing.

---

## Phase 1: Repository Audit, Baseline Build & Hands-Free Wake-Word Reliability *(In Progress)*
**Goal:** Reliable, completely hands-free `"Hey Jarvis"` activation on Windows 11 without keyboard shortcuts.
- [x] Clone repo, verify AGPL-3.0 licence & third-party notices, create `jarvis/dev` branch.
- [x] Baseline automated tests: sidecar (`npm test`), `voice-win` (`cargo test --release`), `hands-win` (`cargo test`).
- [x] Download real Parakeet TDT 0.6B v3 model + ONNX Runtime + Piper TTS multi-voice corpus (clean + noisy) for real end-to-end wake-word testing.
- [x] Root-cause audit of why `"Hey Jarvis"` fails or stalls on Windows 11.
- [ ] Fix voice helper restart config re-sync (`voice_ready` → re-apply `wake`, `wake_name`, `wake_hold`, sensitivity, timeouts).
- [ ] Fix `tick_wake` sliding/reset logic so prior noise or speech cannot lock out `"Hey Jarvis"`.
- [ ] Add configurable microphone sensitivity & listening timeouts (`wake_sensitivity`, `pause_ends`, `nothing_wait`) exposed through voice protocol & settings.
- [ ] Improve `"Hey Jarvis"` wake matching (safe phonetic variants, e.g. `"Hey Jarvice"`, `"Okay Jarvis"`, without raising false positives) + auto-offer/default `Jarvis` wake name when JARVIS look is active.
- [ ] Emit explicit wake/listening/processing/speaking/sleeping status events (including mic-blocked / mic-backoff diagnostics).
- [ ] Support voice goodbye commands (`"Goodbye Jarvis"`, `"Stop listening"`, etc. — verify `live.mjs` coverage) and investigate safe voice interruption while speaking without self-triggering.
- [ ] Verify automated unit tests + real Parakeet corpus benchmark (target: >=95% clean recall, >=85% noisy recall, 0% false positives on negatives).
- [ ] Commit Phase 1 milestone & update `PROGRESS.md` and `CHANGELOG.md`.

## Phase 2: Persistent Memory, Conversational Improvements & Windows Startup
**Goal:** Editable, encrypted, 12-category personal memory (SQLite) + Sydney/KOI/work context + reliable Windows autostart.
- [ ] Design & implement local SQLite personal memory store (`memory.db`, encrypted sensitive fields, schema for all 12 categories, `fact` vs `assumption` confidence flag).
- [ ] Migrate/sync cleanly with existing `memory.json` without breaking Roamies commitments.
- [ ] Add natural-language memory tools (`remember`, `recall`, `update_memory`, `forget`, `export_memory`) + strict secret-scrubbing guard (never store passwords/tokens/keys).
- [ ] Seed editable personal profile template (Sydney/Australia timezone, AUD, KOI subjects ICT201/ICT274/ICT301/ICT303, AI Governance Australia project, work commitments).
- [ ] Verify Windows system tray & `open_at_login` startup reliability + configurable voice/live defaults.

## Phase 3: Gmail, Microsoft Outlook & Google Drive Integrations
**Goal:** Official OAuth 2.0 integrations with read-only defaults, DPAPI token storage, prompt-injection isolation, and explicit send approval.
- [ ] Shared OAuth 2.0 PKCE local-callback flow + Windows DPAPI token storage + disconnect/revoke controls.
- [ ] External-content untrusted data wrapper (prompt-injection defence).
- [ ] Gmail integration: read, search, summarise, detect KOI/bills/fines, download attachments, draft replies, explicit-approval send, optional category monitoring.
- [ ] Microsoft Outlook / Graph integration (personal + Microsoft 365): separate account identity, read/search/summarise/attachments/drafts/calendar/explicit-approval send.
- [ ] Google Drive / Docs / Sheets integration: search by name/content, read/create/organise by subject & week, upload/download, duplicate/outdated detection, non-destructive versioning.

## Phase 4: Moodle, Academic Management & Document Generation
**Goal:** Authentic university task management and KOI-formatted academic document generation.
- [ ] Moodle integration (official Web Services API token where enabled, else authenticated-session browser read without ever bypassing MFA/CAPTCHA/exam controls).
- [ ] Subject enrolment, pending assignments/tutorials, submission status, real deadlines, announcements, material downloads & week-based organisation.
- [ ] Document generator supporting `DOCX`, `PDF`, `XLSX`, `PPTX` with KOI headers/footers, bold questions, coloured headings, Harvard referencing (zero fabricated citations), and per-subject reusable templates.

## Phase 5: Windows Desktop Control & Browser Automation
**Goal:** Reliable desktop & Microsoft Edge automation with strong confirmation gates and emergency stop.
- [ ] Extend `hands-win` / sidecar tools for Microsoft Edge structured automation (Playwright/CDP/UI Automation over blind coordinates).
- [ ] App launch/close, file organisation/renaming, Office apps (Word/Excel/PowerPoint), running apps & browser extensions inspection.
- [ ] Confirmation gates for destructive/sensitive actions + immediate global emergency-stop + full activity audit log.

## Phase 6: Calendar, Reminders & Personal Finance (AUD)
**Goal:** Unified daily briefings and local AUD personal finance tracker.
- [ ] Google Calendar + Outlook Calendar unified schedule, university timetable, work shifts, deadlines, recurring reminders, morning briefing (`"What's my schedule today..."`).
- [ ] Local SQLite AUD finance module: shared household expense splitting, repayment balances, borrowing/lending, income/expenses, rent/tuition/bill & credit card reminders, savings goals (zero autonomous transfers).

## Phase 7: Interface Redesign, Security Testing, Performance & Windows Installer
**Goal:** Futuristic dark/cyan JARVIS UI, security audit, optimisation, and reproducible Windows 11 installer.
- [ ] Dark black + cyan/blue animated circular AI interface, waveform, connected-account, memory, task, API usage/cost & security/permissions dashboards.
- [ ] Security & prompt-injection test suite, dependency audit, performance profiling.
- [ ] Reproducible Windows 11 NSIS installer build via GitHub Actions (`windows-latest`).
