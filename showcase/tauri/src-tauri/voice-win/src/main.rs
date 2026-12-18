// Voice helper for Roamies on Windows and Linux: the twin of voice/main.swift, with the same JSON lines in and out.
// Watches the talk chord (GetAsyncKeyState on Windows, the X server on Linux X11 sessions; neither needs a
// permission), records the default microphone and
// transcribes on this PC with NVIDIA Parakeet TDT 0.6B v3 (int8 ONNX via parakeet-rs). Parakeet isn't a
// streaming model, so live text comes from re-reading the take about once a second.
// Hold the chord = push-to-talk (release sends). Quick tap = hands-free (ends on a pause or another tap).
// While the chord is held, moving the cursor round something circles it (ink.rs); the circled area goes out with
// what was said, as on macOS (Windows only). On Wayland no app can watch the keyboard, so there {"cmd":"toggle"}
// (sent for `roamies --talk`, which people bind to a key) starts a take, and sends it when it comes again or on a
// pause. With the wake word on, the mic stays open between takes and each thing said is read once, on this PC, for
// "Hey Roamies" (wake.rs); hearing it starts a hands-free take. Exits when stdin closes.
//
// roamies-voice --model <dir> [--chord control,option]   normal use (Roamies starts it)
// roamies-voice … --ort <library>                          ONNX Runtime to load (default: the one beside this helper,
//                                                         or ORT_DYLIB_PATH; fetch-onnxruntime.sh puts it in place)
// roamies-voice --test-ort                                loads ONNX Runtime and runs a tiny model: {"type":"ort",…}
// roamies-voice --perms                                   prints {"type":"perms","mic":…}
// roamies-voice --devices                                 prints {"type":"devices",…}: every mic, the default, formats
// roamies-voice --model <dir> --transcribe <wav>          dev: transcribe a file and exit
// roamies-voice --model <dir> --test-audio <wav>          dev: a file stands in for the mic ({"cmd":"listen"} starts)
// roamies-voice --model <dir> --test-audio <wav> --wake   dev: the same with the wake word on, so "Hey Roamies" starts
//                                                         a take (tests/wake_e2e.rs runs it on a spoken recording)

mod aec;
mod audio;
mod ink;
mod keys;
mod neural_vad;
mod onnx;
mod wake;

use aec::EchoCanceller;
use audio::{AudioHealth, MicError, Sink, Source};
use neural_vad::{OpenWakeWord, SileroVad, VoiceProfile};
use parakeet_rs::{ExecutionConfig, ParakeetTDT, Transcriber};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const RATE: u32 = 16_000;

pub fn emit(v: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

pub fn log(s: &str) {
    eprintln!("[voice] {s}");
}

/// The error the app shows when the microphone can't be used; `reason` picks what the Roamie says.
fn mic_error(e: &MicError) -> Value {
    json!({ "type": "error", "code": "no_input", "reason": e.reason, "message": e.detail })
}

pub enum Ev {
    Cmd(Value),
    StdinClosed,
    Level(f64),
    AudioChunk { level: f64, samples: Vec<f32> },
    AudioFailed(MicError),
    Text { take: u64, text: String, last: bool, wake: bool },
    EngineFailed(String),
}

// ---------- transcription (its own thread: loading and reading never stall the hotkey loop) ----------

struct Job {
    take: u64,
    audio: Vec<f32>,
    last: bool,
    /// A read of something said while listening for the wake phrase.
    wake: bool,
}

fn select_next_job(mut jobs: Vec<Job>) -> Job {
    // Drop stale jobs from older takes first so an old closing read never hijacks a newer take.
    let max_take = jobs.iter().map(|j| j.take).max().unwrap_or(0);
    jobs.retain(|j| j.take == max_take);
    match jobs.iter().rposition(|j| j.last) {
        Some(i) => jobs.swap_remove(i),
        None => jobs.pop().expect("at least one job"),
    }
}

fn model_present(dir: &Path) -> bool {
    dir.join("vocab.txt").is_file() && dir.join("encoder-model.int8.onnx").is_file() && dir.join("decoder_joint-model.int8.onnx").is_file()
}

fn load_model(dir: &Path) -> Result<ParakeetTDT, String> {
    // Cap at 4 threads: plenty fast for short commands while reducing ONNX arena RAM & CPU spikes.
    let threads = thread::available_parallelism().map(|n| n.get() / 2).unwrap_or(2).clamp(1, 4);
    let t0 = Instant::now();
    let env = onnx::environment()?;
    let config = ExecutionConfig::new().with_environment(env).with_intra_threads(threads);
    let mut asr = ParakeetTDT::from_pretrained(dir, Some(config)).map_err(|e| e.to_string())?;
    // One short warm-up run, so the first real request doesn't pay for ONNX Runtime's setup.
    let _ = asr.transcribe_samples(vec![0.0; RATE as usize / 2], RATE, 1, None);
    log(&format!("model ready in {:.1}s ({threads} threads)", t0.elapsed().as_secs_f64()));
    Ok(asr)
}

fn write_temp_wav(samples: &[f32], take: u64) -> Option<PathBuf> {
    if samples.len() < RATE as usize / 5 {
        return None;
    }
    let path = std::env::temp_dir().join(format!("jarvis-voice-{}-{take}.wav", std::process::id()));
    let spec = hound::WavSpec { channels: 1, sample_rate: RATE, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    let mut w = hound::WavWriter::create(&path, spec).ok()?;
    for &s in samples {
        let clamped = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
        w.write_sample(clamped).ok()?;
    }
    w.finalize().ok()?;
    Some(path)
}

fn transcribe(asr: &mut ParakeetTDT, audio: Vec<f32>) -> String {
    if audio.len() < RATE as usize / 5 {
        return String::new();
    }
    match asr.transcribe_samples(audio, RATE, 1, None) {
        Ok(r) => r.text.split_whitespace().collect::<Vec<_>>().join(" "),
        Err(e) => {
            log(&format!("transcribe: {e}"));
            String::new()
        }
    }
}

fn spawn_engine(dir: PathBuf, tx: SyncSender<Ev>) -> (Sender<Job>, thread::JoinHandle<()>) {
    let (jtx, jrx) = mpsc::channel::<Job>();
    let handle = thread::spawn(move || {
        let mut asr = match load_model(&dir) {
            Ok(a) => a,
            Err(e) => {
                log(&format!("model failed to load: {e}"));
                let _ = tx.send(Ev::EngineFailed(e));
                return;
            }
        };
        while let Ok(first) = jrx.recv() {
            // Only the newest take's live read matters; a closing read on the newest take always runs.
            let mut jobs = vec![first];
            jobs.extend(jrx.try_iter());
            let job = select_next_job(jobs);
            let text = transcribe(&mut asr, job.audio);
            if tx.send(Ev::Text { take: job.take, text, last: job.last, wake: job.wake }).is_err() {
                return;
            }
        }
    });
    (jtx, handle)
}

// ---------- the talk session (port of the Voice class in voice/main.swift) ----------

#[derive(Clone, Copy, PartialEq, Debug)]
enum Phase {
    Idle,
    // Listening quietly for the wake phrase (nothing shown); hearing it turns into a hands-free take.
    Wake,
    // JARVIS is speaking via TTS while AEC + barge-in listens for user interruption.
    Speaking,
    Armed,
    Holding,
    HandsFree,
    Finishing,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum BargeInMode {
    /// Default: interrupt TTS ONLY on "Jarvis" / "Hey Jarvis" (OWW or Parakeet scan_barge_in), ignoring room noise.
    Wake,
    /// Opt-in: interrupt TTS on any sustained clean human voice.
    Voice,
    /// Disable audio barge-in during TTS (talk chord / toggle still interrupts).
    Off,
}

impl BargeInMode {
    fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "voice" | "any" => Self::Voice,
            "off" | "none" | "disabled" => Self::Off,
            _ => Self::Wake,
        }
    }
}

/// Pre-finish speech-energy gate: rejects silence or transient clicks (<180 ms of voiced frames)
/// before exporting a WAV or emitting "Transcribing…".
fn has_real_speech(samples: &[f32]) -> bool {
    const FRAME: usize = 480; // 30 ms @ 16 kHz
    const MIN_VOICED_FRAMES: usize = 6; // 180 ms total voiced energy
    const MIN_FRAME_RMS: f32 = 0.006;
    if samples.len() < FRAME * MIN_VOICED_FRAMES {
        return false;
    }
    let mut voiced = 0usize;
    for chunk in samples.chunks_exact(FRAME) {
        let rms = (chunk.iter().map(|s| s * s).sum::<f32>() / FRAME as f32).sqrt();
        if rms >= MIN_FRAME_RMS {
            voiced += 1;
            if voiced >= MIN_VOICED_FRAMES {
                return true;
            }
        }
    }
    false
}

const TAP_LIMIT: f64 = 0.25;
// A release must last this long to count, so one glitchy frame of key state can't end a session.
const RELEASE_DEBOUNCE: f64 = 0.09;
const PAUSE_ENDS: f64 = 1.0;
const MAX_SESSION: f64 = 60.0;
// Keep the mic open a moment after release so a word said while letting go isn't clipped.
const TAIL: f64 = 0.15;
const FINAL_TIMEOUT: f64 = 30.0;
const READ_EVERY: f64 = 0.8;
// Parakeet makes up words ("Thank you.") from silence, so a take is only read once the mic heard a voice:
// about -49 dBFS, above room noise and below quiet speech.
const SPEECH_LEVEL: f64 = 0.15;
// A take the app opened itself (auto-listen) counts as speech only once a voice stays up this long without a break:
// 220 ms rejects desk taps, clicks, coughs, and brief room noise while catching real spoken words cleanly.
const VOICE_ONSET: f64 = 0.22;
// Brief settle window after TTS ends so decaying speaker reverb doesn't false-trigger HandsFree/Wake.
const REVERB_SETTLE: f64 = 0.28;
// Sustained clean human voice duration required to trigger speaker barge-in (Voice mode) or wake-probe (Wake mode).
const BARGE_ONSET: f64 = 0.26;
// Pre-roll kept during Speaking so the first syllable of a barge-in command is never clipped.
const BARGE_PREROLL: f64 = 0.40;
// Hands-free, a take also ends once this much more sound came in without new words: steady noise or a voice in the
// background can keep the level up, but it doesn't keep adding to what was said (#64).
const STALE_ENDS: f64 = 4.0;
// Wake listening keeps this much sound while nobody talks, and starts what's said this far before the voice was heard.
const WAKE_KEEP: f64 = 0.75;
const WAKE_PREROLL: f64 = 0.55;
// Something said is read once for the phrase: at its first pause, or this long after it started (the phrase has to
// come first, so a longer read wouldn't find it anyway).
const WAKE_PAUSE: f64 = 0.45;
const WAKE_LONGEST: f64 = 2.5;
const WAKE_COOLDOWN: f64 = 1.5;

/// The room's steady noise on the level scale, so background noise (a fan, a TV, a busy room) doesn't count as talking
/// and keep a hands-free take open (#64). It starts at the take's first reading, falls almost at once to a quieter
/// level and rises slowly to a louder one: speech dips between words, so it barely moves the floor, while noise that
/// stays up soon becomes it.
struct NoiseFloor {
    level: f64,
    at: Option<f64>,
    /// 0.0 (less sensitive, noisy room) to 1.0 (more sensitive, quiet mic); 0.5 matches the original defaults.
    sensitivity: f64,
}

impl Default for NoiseFloor {
    fn default() -> Self {
        NoiseFloor { level: 0.0, at: None, sensitivity: 0.5 }
    }
}

impl NoiseFloor {
    const FALL: f64 = 0.05;
    const RISE: f64 = 4.0;
    const RISE_SPEECH: f64 = 12.0;

    fn set_sensitivity(&mut self, s: f64) {
        self.sensitivity = s.clamp(0.0, 1.0);
    }

    /// Clear learned floor state on mic reopen WITHOUT erasing the user's sensitivity setting.
    fn reset(&mut self) {
        self.level = 0.0;
        self.at = None;
    }

    fn above(&self) -> f64 {
        0.35 - 0.20 * self.sensitivity
    }

    fn voice_min(&self) -> f64 {
        0.28 - 0.16 * self.sensitivity
    }

    /// Takes the next level reading; true when it's loud enough over the room to be someone talking.
    fn is_voice(&mut self, v: f64, now: f64) -> bool {
        let vmin = self.voice_min();
        let Some(at) = self.at.replace(now) else {
            self.level = v;
            return v > vmin;
        };
        let dt = (now - at).clamp(0.0, 1.0);
        let voice = v > vmin.max(self.level + self.above());
        let tau = if v < self.level {
            Self::FALL
        } else if voice {
            Self::RISE_SPEECH
        } else {
            Self::RISE
        };
        self.level += (v - self.level) * (dt / tau).min(1.0);
        voice
    }
}

/// What was said, ignoring case and punctuation: a re-read that only moves a comma isn't new words.
fn words(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric() || c.is_whitespace()).flat_map(char::to_lowercase).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

struct Voice {
    phase: Phase,
    chord: u8,
    chord_at: f64,
    listen_at: f64,
    /// How long a hands-free take waits for words before giving up (auto-listen's setting; 8 s otherwise).
    nothing_wait: f64,
    /// Configurable default listening timeout (3..=15 s) and end-of-speech pause (0.6..=4.0 s).
    default_nothing_wait: f64,
    pause_ends: f64,
    heard_at: f64,
    voice_at: f64,
    floor: NoiseFloor,
    level_at: f64,
    released_at: Option<f64>,
    blocked: bool,
    prev_chord: bool,
    report_empty: bool,
    spoke: bool,
    /// Opened by the app, not by a key (auto-listen): only a sustained voice starts reading (VOICE_ONSET).
    needs_voice: bool,
    /// How long the voice has been up without a break, and when the last level reading came in.
    voice_run: f64,
    last_level: f64,
    best: String,
    // Each session gets a new take number; results for older takes are ignored.
    take: u64,
    buf: Arc<Mutex<Vec<f32>>>,
    aec: Arc<Mutex<EchoCanceller>>,
    /// Speech-gated AEC flag: true ONLY in Phase::Speaking so idle Wake/HandsFree never runs 125 Hz FFTs.
    aec_active: Arc<AtomicBool>,
    /// Hangover timestamp for the -52 dBFS RMS pre-gate before Silero/OWW ONNX inferences during quiet Wake.
    neural_gate_until: f64,
    silero_recent_until: f64,
    voice_profile: VoiceProfile,
    voice_profile_path: Option<PathBuf>,
    enroll_remaining: u8,
    enroll_target: usize,
    silero: Option<SileroVad>,
    oww: Option<OpenWakeWord>,
    source: Option<Source>,
    engine: Option<Sender<Job>>,
    engine_error: Option<String>,
    /// Cloud STT enabled (Groq/OpenAI/Deepgram): saves clean WAV clip on finalize and skips redundant slow final Parakeet pass.
    cloud_stt: bool,
    last_audio_file: Option<PathBuf>,
    reading: bool,
    read_at: f64,
    read_len: usize,
    // How much of the take had come in when its words last changed.
    heard_len: usize,
    tail_until: Option<f64>,
    final_until: Option<f64>,
    test_audio: Option<PathBuf>,
    ink: ink::Ink,
    // Wake word: on in settings; held off while Roamies answers and speaks; resting just after a take.
    wake_on: bool,
    wake_hold: bool,
    wake_state: &'static str,
    wake: wake::WakeWord,
    wake_cooldown_until: f64,
    wake_retry_at: f64,
    wake_started_at: f64,
    wake_check_at: Option<f64>,
    wake_drops: usize,
    zombie_retries: usize,
    mic_muted_logged: bool,
    last_drop_log: f64,
    // Speaker barge-in state (Phase::Speaking)
    barge_in_mode: BargeInMode,
    speaking_started_at: f64,
    reverb_settle_until: f64,
    barge_run: f64,
    barge_samples: usize,
    barge_frames: u8,
    barge_speech_until: f64,
    barge_probe_at: f64,
    barge_reading: bool,
    // What's being said while listening for the phrase: where it starts in the buffer, when, whether it was read.
    utter: Option<usize>,
    utter_at: f64,
    utter_read: bool,
    early_wake_read: bool,
    mid_wake_read: bool,
    wake_reading: bool,
    // This take was started by the phrase, which took this many words: they aren't part of what was said.
    woke: bool,
    wake_words: usize,
    tx: SyncSender<Ev>,
    t0: Instant,
}

impl Voice {
    fn new(engine: Option<Sender<Job>>, test_audio: Option<PathBuf>, tx: SyncSender<Ev>) -> Voice {
        Voice {
            phase: Phase::Idle,
            chord: keys::mask(&["control".into(), "option".into()]).expect("default chord"),
            chord_at: 0.0,
            listen_at: 0.0,
            nothing_wait: 8.0,
            default_nothing_wait: 8.0,
            pause_ends: PAUSE_ENDS,
            heard_at: 0.0,
            voice_at: 0.0,
            floor: NoiseFloor::default(),
            level_at: 0.0,
            released_at: None,
            blocked: false,
            prev_chord: false,
            report_empty: false,
            spoke: false,
            needs_voice: false,
            voice_run: 0.0,
            last_level: 0.0,
            best: String::new(),
            take: 0,
            buf: Arc::new(Mutex::new(Vec::new())),
            aec: Arc::new(Mutex::new(EchoCanceller::new())),
            aec_active: Arc::new(AtomicBool::new(false)),
            neural_gate_until: 0.0,
            silero_recent_until: 0.0,
            voice_profile: VoiceProfile::new(),
            voice_profile_path: None,
            enroll_remaining: 0,
            enroll_target: 3,
            silero: None,
            oww: None,
            source: None,
            engine,
            engine_error: None,
            cloud_stt: false,
            last_audio_file: None,
            reading: false,
            read_at: 0.0,
            read_len: 0,
            heard_len: 0,
            tail_until: None,
            final_until: None,
            test_audio,
            ink: ink::Ink::default(),
            wake_on: false,
            wake_hold: false,
            wake_state: "off",
            wake: wake::WakeWord::default(),
            wake_cooldown_until: 0.0,
            wake_retry_at: 0.0,
            wake_started_at: 0.0,
            wake_check_at: None,
            wake_drops: 0,
            zombie_retries: 0,
            mic_muted_logged: false,
            last_drop_log: 0.0,
            barge_in_mode: BargeInMode::Wake,
            speaking_started_at: 0.0,
            reverb_settle_until: 0.0,
            barge_run: 0.0,
            barge_samples: 0,
            barge_frames: 0,
            barge_speech_until: 0.0,
            barge_probe_at: 0.0,
            barge_reading: false,
            utter: None,
            utter_at: 0.0,
            utter_read: false,
            early_wake_read: false,
            mid_wake_read: false,
            wake_reading: false,
            woke: false,
            wake_words: 0,
            tx,
            t0: Instant::now(),
        }
    }

    fn load_wake_models(&mut self, dir: &Path) {
        self.silero = SileroVad::load(dir);
        self.oww = OpenWakeWord::load(dir, "hey_jarvis_v0.1.onnx");
    }

    fn load_voice_profile(&mut self, path: PathBuf) {
        self.voice_profile = VoiceProfile::load_file(&path);
        if self.voice_profile.is_enrolled() {
            log(&format!(
                "voice profile loaded ({} samples, strictness {:.2})",
                self.voice_profile.samples(),
                self.voice_profile.strictness()
            ));
        }
        self.voice_profile_path = Some(path);
    }

    fn emit_voice_profile(&self, note: &str) {
        emit(json!({
            "type": "voice_profile",
            "enrolled": self.voice_profile.is_enrolled(),
            "enrolling": self.enroll_remaining > 0,
            "samples": if self.enroll_remaining > 0 { self.enroll_target.saturating_sub(self.enroll_remaining as usize) } else { self.voice_profile.samples() },
            "target": self.enroll_target,
            "strictness": self.voice_profile.strictness(),
            "note": note,
        }));
    }

    fn now(&self) -> f64 {
        self.t0.elapsed().as_secs_f64()
    }

    fn set_chord(&mut self, names: &[String]) {
        let Some(m) = keys::mask(names) else { return log(&format!("ignored chord {names:?}")) };
        if self.phase == Phase::Wake {
            self.stop_wake();
        } else if self.phase == Phase::Speaking {
            self.stop_speaking(false);
        } else if self.phase != Phase::Idle {
            self.cancel();
        }
        self.chord = m;
        self.blocked = true;
        log(&format!("talk chord: {}", names.join("+")));
    }

    fn tick(&mut self) {
        let now = self.now();
        // Watchdog for Windows WASAPI zombie streams (stalled callbacks after sleep/wake or BT/Zoom switch),
        // hardware-mute state (logged cleanly once without reopening), and 1 Hz RT drop counter diagnostics.
        if self.test_audio.is_none() {
            if let Some(src) = &self.source {
                let muted = src.health.is_muted();
                if muted && !self.mic_muted_logged {
                    self.mic_muted_logged = true;
                    log("microphone appears hardware-muted (all-zero audio stream; keeping stream open)");
                } else if !muted && self.mic_muted_logged {
                    self.mic_muted_logged = false;
                    log("microphone unmuted (audio resumed)");
                }
                if now - self.last_drop_log >= 1.0 {
                    self.last_drop_log = now;
                    let (buf_d, ch_d, aec_s) = src.health.take_drops();
                    if buf_d > 0 || ch_d > 0 || aec_s > 0 {
                        log(&format!("audio RT drops (1s): buf={buf_d} channel={ch_d} aec_skip={aec_s}"));
                    }
                }
                if src.health.is_zombie() {
                    log("audio stream zombie detected (callbacks stalled >2.8s) — rebuilding");
                    let prev_phase = self.phase;
                    self.stop_audio();
                    match prev_phase {
                        Phase::Wake => {
                            self.phase = Phase::Idle;
                            self.zombie_retries = self.zombie_retries.saturating_add(1);
                            let wait = [3.0, 6.0, 15.0, 30.0][(self.zombie_retries - 1).min(3)];
                            self.wake_retry_at = now + wait;
                            self.emit_wake_state("backoff");
                        }
                        Phase::Speaking => {
                            self.phase = Phase::Idle;
                        }
                        Phase::Armed | Phase::Holding | Phase::HandsFree => {
                            if self.open_audio().is_err() {
                                emit(mic_error(&MicError::new("lost", "microphone stream stalled after sleep or device change")));
                                self.cancel();
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        self.tick_keys(now, keys::held());
        self.ink.set_armed(matches!(self.phase, Phase::Armed | Phase::Holding), now);
        self.ink.follow(now);
        match self.phase {
            Phase::Holding | Phase::HandsFree => self.maybe_read(now),
            Phase::Wake => self.tick_wake(now),
            Phase::Speaking => self.tick_speaking(),
            Phase::Finishing => {
                if self.tail_until.is_some_and(|t| now >= t) {
                    self.tail_until = None;
                    self.close_take(now);
                } else if self.final_until.is_some_and(|t| now >= t) {
                    log("final read timed out");
                    self.finalize();
                }
            }
            _ => {}
        }
    }

    fn tick_keys(&mut self, now: f64, f: keys::Held) {
        let held = f.mods & self.chord;
        let down = held == self.chord; // once talking, a stray extra modifier doesn't count as letting go
        let extra = f.mods & !self.chord != 0 || f.altgr;
        let chord = down && !extra;
        let prev = self.prev_chord;
        self.prev_chord = chord;
        if held == 0 {
            self.blocked = false;
        }
        let released = if down {
            self.released_at = None;
            false
        } else {
            let at = *self.released_at.get_or_insert(now);
            now - at >= RELEASE_DEBOUNCE
        };

        match self.phase {
            Phase::Idle => {
                if chord && !prev && !self.blocked {
                    self.arm(now);
                } else if self.wake_allowed(now) {
                    self.start_wake(now);
                }
            }
            Phase::Wake => {
                if chord && !prev && !self.blocked {
                    self.stop_wake();
                    self.arm(now);
                } else if !self.wake_on || self.wake_hold {
                    self.stop_wake();
                }
            }
            Phase::Speaking => {
                if chord && !prev && !self.blocked {
                    emit(json!({ "type": "barge_in", "trigger": "chord" }));
                    self.stop_speaking(false);
                    self.arm(now);
                }
            }
            Phase::Armed => {
                // Only the first moment decides shortcut vs. talk: the chord plus a key or another modifier is a shortcut.
                if down && (extra || keys::other_key_down()) {
                    log("not a talk: the chord was part of a shortcut");
                    self.cancel();
                    self.blocked = true;
                } else if released {
                    self.phase = Phase::HandsFree;
                    self.show_listening("handsfree", now);
                } else if down && now - self.chord_at >= TAP_LIMIT {
                    self.phase = Phase::Holding;
                    self.show_listening("hold", now);
                }
            }
            Phase::Holding => {
                if released {
                    self.end("released", now);
                    self.finish();
                } else if now - self.listen_at > MAX_SESSION {
                    self.end("max length", now);
                    self.finish();
                }
            }
            Phase::HandsFree => {
                // Pressing again switches to push-to-talk; letting go then sends.
                if chord && !prev && !self.blocked {
                    self.phase = Phase::Holding;
                    self.released_at = None;
                    return;
                }
                let quiet = now - self.heard_at.max(self.voice_at);
                let stale = self.read_len.saturating_sub(self.heard_len) as f64 / RATE as f64;
                // Hybrid Cloud STT fix: finalize promptly on speech pause even when Parakeet is also loaded.
                let cloud_done = self.cloud_stt && self.spoke && (now - self.voice_at) > self.pause_ends;
                if (!self.best.is_empty() && quiet > self.pause_ends) || cloud_done {
                    self.end("pause", now);
                    self.finish();
                } else if !self.best.is_empty() && stale > STALE_ENDS {
                    self.end("no new words", now);
                    self.finish();
                } else if self.best.is_empty() && !self.reading && now - self.listen_at > self.nothing_wait && now - self.voice_at > self.pause_ends {
                    self.end("nothing heard", now);
                    self.cancel();
                } else if now - self.listen_at > MAX_SESSION {
                    self.end("max length", now);
                    self.finish();
                }
            }
            Phase::Finishing => {}
        }
    }

    fn end(&self, why: &str, now: f64) {
        log(&format!("session end: {why} after {:.1}s", now - self.listen_at));
    }

    fn arm(&mut self, now: f64) {
        self.phase = Phase::Armed;
        self.nothing_wait = self.default_nothing_wait;
        self.chord_at = now;
        self.best.clear();
        self.last_audio_file = None;
        self.spoke = false;
        self.needs_voice = false;
        self.voice_run = 0.0;
        self.last_level = now;
        self.take += 1;
        self.reading = false;
        self.read_len = 0;
        self.heard_len = 0;
        // Start the mic now so the first word isn't lost (a shortcut cancels it a moment later).
        if (self.engine.is_some() || self.cloud_stt) && keys::mic_allowed() {
            self.start_audio();
        }
    }

    fn show_listening(&mut self, mode: &str, now: f64) {
        self.listen_at = now;
        self.heard_at = now;
        self.voice_at = now;
        self.read_at = now;
        if self.engine.is_none() && !self.cloud_stt {
            let code = if self.engine_error.is_some() { "recognition" } else { "model_missing" };
            emit(json!({ "type": "error", "code": code, "message": self.engine_error.clone().unwrap_or_default() }));
            return self.cancel();
        }
        if !keys::mic_allowed() {
            emit(json!({ "type": "error", "code": "permission", "what": "microphone" }));
            return self.cancel();
        }
        if self.source.is_none() {
            self.start_audio();
            if self.phase == Phase::Idle {
                return;
            }
        }
        emit(json!({ "type": "state", "state": "listening", "mode": mode }));
        if !self.best.is_empty() {
            emit(json!({ "type": "partial", "text": self.best }));
        }
    }

    fn open_audio(&mut self) -> Result<(), MicError> {
        self.buf.lock().unwrap().clear();
        // Preserve user-configured sensitivity across mic reopens!
        self.floor.reset();
        if let Ok(mut aec) = self.aec.lock() {
            aec.reset();
        }
        if let Some(s) = self.silero.as_mut() {
            s.reset();
        }
        if let Some(o) = self.oww.as_mut() {
            o.reset();
        }
        let health = Arc::new(AudioHealth::new());
        let aec_opt = if self.test_audio.is_none() { Some(self.aec.clone()) } else { None };
        let sink = Sink::new(self.buf.clone(), self.tx.clone(), aec_opt, self.aec_active.clone(), health);
        let started = match &self.test_audio {
            Some(p) => audio::play_file(p, sink).map_err(|e| MicError::new("failed", e)),
            None => audio::open_mic(sink),
        };
        self.source = Some(started?);
        self.zombie_retries = 0;
        self.mic_muted_logged = false;
        Ok(())
    }

    fn start_audio(&mut self) {
        if let Err(e) = self.open_audio() {
            log(&format!("audio: {} ({})", e.detail, e.reason));
            emit(mic_error(&e));
            self.cancel();
        }
    }

    fn stop_audio(&mut self) {
        self.aec_active.store(false, Ordering::Relaxed);
        self.source = None;
        self.mic_muted_logged = false;
    }

    // While listening: re-read the whole take now and then, for live text and pause detection.
    fn maybe_read(&mut self, now: f64) {
        let Some(engine) = &self.engine else { return };
        if !self.spoke || self.reading || now - self.read_at < READ_EVERY {
            return;
        }
        let audio = self.buf.lock().unwrap().clone();
        if audio.len() < RATE as usize / 2 || audio.len() < self.read_len + RATE as usize * 3 / 10 {
            return;
        }
        self.read_at = now;
        self.read_len = audio.len();
        self.reading = engine.send(Job { take: self.take, audio, last: false, wake: false }).is_ok();
    }

    fn finish(&mut self) {
        if !matches!(self.phase, Phase::Armed | Phase::Holding | Phase::HandsFree) {
            return;
        }
        let shown = self.phase != Phase::Armed;
        self.report_empty = shown;
        self.phase = Phase::Finishing;
        self.ink.capture(self.now());
        if shown {
            emit(json!({ "type": "state", "state": "processing" }));
        }
        if self.source.is_none() {
            return self.finalize();
        }
        self.tail_until = Some(self.now() + TAIL);
    }

    // Mic off, export WAV clip when cloud STT is enabled (skipping redundant slow final Parakeet pass), else run final read.
    fn close_take(&mut self, now: f64) {
        self.stop_audio();
        let audio = std::mem::take(&mut *self.buf.lock().unwrap());
        let voiced = !self.best.is_empty() || has_real_speech(&audio);
        if !voiced {
            self.spoke = false;
            self.last_audio_file = None;
            return self.finalize();
        }
        self.last_audio_file = if self.cloud_stt && self.spoke { write_temp_wav(&audio, self.take) } else { None };
        if self.cloud_stt && self.last_audio_file.is_some() {
            return self.finalize();
        }
        match &self.engine {
            Some(engine) if self.spoke && engine.send(Job { take: self.take, audio, last: true, wake: false }).is_ok() => self.final_until = Some(now + FINAL_TIMEOUT),
            _ => self.finalize(),
        }
    }

    fn on_text(&mut self, take: u64, text: String, last: bool) {
        if take != self.take {
            return;
        }
        if !last {
            self.reading = false;
        }
        // A take started by the wake phrase: the phrase itself isn't part of what was said.
        let text = if self.woke && !text.is_empty() {
            self.wake.scan_barge_in(&text).rest.unwrap_or_else(|| wake::dropping(self.wake_words, &text))
        } else {
            text
        };
        // A closing read that came back empty keeps whatever the live reads heard.
        if !text.is_empty() && text != self.best {
            if words(&text) != words(&self.best) {
                self.heard_at = self.now();
                if !last {
                    self.heard_len = self.read_len;
                }
            }
            self.best = text;
            if !matches!(self.phase, Phase::Idle | Phase::Armed) {
                emit(json!({ "type": "partial", "text": self.best }));
            }
        }
        if last && self.phase == Phase::Finishing {
            self.finalize();
        }
    }

    fn on_level(&mut self, v: f64) {
        let now = self.now();
        self.level_reading(v, now);
    }

    fn reset_barge_evidence(&mut self) {
        self.barge_samples = 0;
        self.barge_frames = 0;
        self.barge_speech_until = 0.0;
        self.barge_run = 0.0;
        self.barge_reading = false;
        self.silero_recent_until = 0.0;
    }

    fn note_barge_frame(&mut self, now: f64, prob: Option<f32>) {
        if prob.is_some_and(|p| p >= 0.68) {
            self.barge_frames = self.barge_frames.saturating_add(1);
            if self.barge_frames >= 2 {
                self.barge_speech_until = now + 0.20;
            }
        } else {
            self.barge_frames = 0;
        }
    }

    fn barge_owner_matches(&self, clip: &[f32]) -> bool {
        !self.voice_profile.is_enrolled() || self.voice_profile.similarity(clip)
            .is_some_and(|score| score >= self.voice_profile.strictness())
    }

    fn barge_wake_hit(&mut self, now: f64, score: f32) -> bool {
        // OWW already debounces two consecutive 80 ms hits. Require independent Silero evidence too.
        if self.phase != Phase::Speaking || self.barge_in_mode != BargeInMode::Wake
            || now < self.reverb_settle_until || now >= self.barge_speech_until
            || !score.is_finite() || score < 0.62
        {
            return false;
        }
        if self.voice_profile.is_enrolled() {
            let buf = self.buf.lock().unwrap();
            let n = self.barge_samples.min(RATE as usize * 12 / 10);
            if !self.barge_owner_matches(&buf[buf.len().saturating_sub(n)..]) {
                return false;
            }
        }
        self.trigger_barge_in("wake", now);
        true
    }

    fn on_audio_chunk(&mut self, v: f64, samples: &[f32]) {
        let now = self.now();
        if matches!(self.phase, Phase::Wake | Phase::Speaking) && now < self.reverb_settle_until {
            self.buf.lock().unwrap().clear();
            return;
        }
        if self.phase == Phase::Speaking && self.barge_in_mode == BargeInMode::Wake {
            // Sink::feed passes raw mic through without a render reference. Fail closed in that case.
            let clean = self.aec_active.load(Ordering::Relaxed)
                && self.aec.lock().is_ok_and(|aec| aec.render_active);
            if !clean || self.silero.is_none() {
                if self.barge_samples != 0 {
                    if self.barge_reading {
                        self.take += 1; // Discard any in-flight transcript from the previous reference.
                    }
                    self.reset_barge_evidence();
                    if let Some(s) = self.silero.as_mut() { s.reset(); }
                    if let Some(o) = self.oww.as_mut() { o.reset(); }
                }
                return;
            }
        }
        // Sink::feed already applies an 80 Hz HPF on incoming mic frames; avoid cascading a second HPF that attenuates low voice fundamentals.
        let filtered: &[f32] = samples;
        // -52 dBFS RMS pre-gate with 500 ms hangover: skips ~69 ONNX inferences/sec in dead silence
        // while keeping instant wake/speech onset sensitivity when someone begins speaking.
        let chunk_rms = if filtered.is_empty() {
            0.0f32
        } else {
            (filtered.iter().map(|s| s * s).sum::<f32>() / filtered.len() as f32).sqrt()
        };
        if chunk_rms >= 0.0025 {
            self.neural_gate_until = now + 0.50;
        }
        let run_neural = self.phase != Phase::Wake || now <= self.neural_gate_until || self.utter.is_some();
        let silero_prob = if self.phase == Phase::Speaking && self.barge_in_mode == BargeInMode::Wake {
            // Silero repeats the previous score between 512-sample windows. Count only fresh scores.
            let mut tail = filtered;
            let mut prob = None;
            while !tail.is_empty() {
                let n = tail.len().min(512 - self.barge_samples % 512);
                prob = self.silero.as_mut().and_then(|vad| vad.process(&tail[..n]));
                self.barge_samples += n;
                tail = &tail[n..];
                if self.barge_samples % 512 == 0 {
                    self.note_barge_frame(now, prob);
                }
            }
            prob
        } else if run_neural {
            self.silero.as_mut().and_then(|vad| vad.process(filtered))
        } else {
            self.silero.as_ref().map(|_| 0.0)
        };
        if silero_prob.is_some_and(|p| p >= 0.42) {
            self.silero_recent_until = now + 0.70;
        }
        if run_neural && matches!(self.phase, Phase::Wake | Phase::Speaking) {
            let allow_oww = self.phase == Phase::Wake
                || (self.barge_in_mode == BargeInMode::Wake && now - self.speaking_started_at >= REVERB_SETTLE);
            if allow_oww {
                let oww_hit = self.oww.as_mut().and_then(|oww| oww.process(filtered));
                if let Some(score) = oww_hit {
                    if self.phase == Phase::Speaking {
                        // Require slightly stronger OWW confidence during active TTS playback.
                        if self.barge_wake_hit(now, score) {
                            log(&format!("barge-in: openWakeWord triggered ({score:.2})"));
                            return;
                        }
                    } else if self.phase == Phase::Wake && now >= self.reverb_settle_until {
                        // Noise-rejection gate: if Silero VAD is active and saw zero recent speech, ignore weak spikes.
                        if self.silero.is_some() && now > self.silero_recent_until && score < 0.88 {
                            log(&format!("wake: ignored non-speech OWW spike ({score:.2})"));
                            self.level_reading_with_vad(v, now, silero_prob);
                            return;
                        }
                        // Extract recent ~1.2s of audio for owner voiceprint enrollment or verification.
                        let clip: Vec<f32> = {
                            let buf = self.buf.lock().unwrap();
                            let take_n = (1.2 * RATE as f64) as usize;
                            let start = buf.len().saturating_sub(take_n);
                            buf[start..].to_vec()
                        };
                        if self.enroll_remaining > 0 {
                            if let Some((count, done)) = self.voice_profile.enroll_sample(&clip, self.enroll_target) {
                                self.enroll_remaining = self.enroll_remaining.saturating_sub(1);
                                if done {
                                    self.enroll_remaining = 0;
                                    if let Some(ref p) = self.voice_profile_path {
                                        if let Err(e) = self.voice_profile.save_file(p) {
                                            log(&format!("voice profile save failed: {e}"));
                                        }
                                    }
                                    log(&format!("voice profile enrolled ({count} samples)"));
                                    self.emit_voice_profile("Voice calibration complete! JARVIS is now tuned to your voice.");
                                } else {
                                    let left = self.enroll_target.saturating_sub(count);
                                    log(&format!("voice profile sample {count}/{} captured", self.enroll_target));
                                    self.emit_voice_profile(&format!(
                                        "Captured sample {count}/{} — say \"Hey JARVIS\" {left} more time{}…",
                                        self.enroll_target,
                                        if left == 1 { "" } else { "s" }
                                    ));
                                }
                            } else {
                                self.emit_voice_profile("Sample was too quiet — please say \"Hey JARVIS\" clearly.");
                            }
                            return;
                        }
                        let (owner_ok, sim) = self.voice_profile.matches(&clip);
                        if !owner_ok {
                            log(&format!(
                                "wake: rejected non-owner voice (oww={score:.2}, sim={:.2} < {:.2})",
                                sim.unwrap_or(0.0),
                                self.voice_profile.strictness()
                            ));
                            self.level_reading_with_vad(v, now, silero_prob);
                            return;
                        }
                        log(&format!(
                            "wake: openWakeWord triggered ({score:.2}{})",
                            sim.map(|s| format!(", owner sim={s:.2}")).unwrap_or_default()
                        ));
                        self.trigger_neural_wake(now);
                        return;
                    }
                }
            }
        }
        self.level_reading_with_vad(v, now, silero_prob);
    }

    fn level_reading(&mut self, v: f64, now: f64) {
        self.level_reading_with_vad(v, now, None);
    }

    fn level_reading_with_vad(&mut self, v: f64, now: f64, silero_prob: Option<f32>) {
        let dt = (now - self.last_level).clamp(0.0, 0.1);
        self.last_level = now;
        if self.phase == Phase::Wake && self.floor.at.is_none() {
            log("wake: receiving audio");
        }
        let energy_voice = self.floor.is_voice(v, now);
        // When Silero VAD v5 is loaded, fuse neural speech probability with energy gating to reject clicks/fans/music.
        // In HandsFree, require slightly cleaner neural speech so steady background noise doesn't stretch takes out.
        let voice = match silero_prob {
            Some(p) if self.phase == Phase::HandsFree => p >= 0.56 || (energy_voice && p >= 0.44),
            Some(p) => p >= 0.50 || (energy_voice && p >= 0.35),
            None => energy_voice,
        };
        if self.phase == Phase::Speaking {
            if self.barge_in_mode == BargeInMode::Off {
                return;
            }
            if now - self.speaking_started_at >= REVERB_SETTLE {
                let strong_human = match silero_prob {
                    Some(p) => p >= 0.68 && v > self.floor.voice_min().max(0.24),
                    None => energy_voice && v > (self.floor.voice_min() + 0.10).max(0.32),
                };
                self.barge_run = if strong_human { self.barge_run + dt } else { (self.barge_run - dt * 2.0).max(0.0) };
                match self.barge_in_mode {
                    BargeInMode::Voice => {
                        if self.barge_run >= BARGE_ONSET {
                            log(&format!("barge-in: sustained human voice ({:.2}s, level {:.2})", self.barge_run, v));
                            self.trigger_barge_in("voice", now);
                        }
                    }
                    BargeInMode::Wake => {
                        // In Wake barge-in mode, NEVER interrupt on arbitrary room sound/voice.
                        // When Parakeet is loaded, run lightweight wake-only probes on sustained speech
                        // so bare "Jarvis" or "Hey Jarvis" interrupts reliably even without OWW.
                        if now < self.barge_speech_until && self.barge_run >= 0.16
                            && !self.barge_reading
                            && now - self.barge_probe_at >= 0.20
                        {
                            if let Some(engine) = &self.engine {
                                let audio = {
                                    let buf = self.buf.lock().unwrap();
                                    let take_n = self.barge_samples.min(2 * RATE as usize);
                                    let start = buf.len().saturating_sub(take_n);
                                    buf[start..].to_vec()
                                };
                                if has_real_speech(&audio) && self.barge_owner_matches(&audio) {
                                    self.barge_probe_at = now;
                                    self.barge_reading = engine
                                        .send(Job { take: self.take, audio, last: false, wake: true })
                                        .is_ok();
                                }
                            }
                        }
                    }
                    BargeInMode::Off => {}
                }
            }
            return;
        }
        // Suppress residual speaker reverb right after TTS stops so echo tail never triggers false listening.
        if now < self.reverb_settle_until {
            self.voice_run = 0.0;
            return;
        }
        self.voice_run = if voice { self.voice_run + dt } else { 0.0 };
        if voice {
            self.voice_at = now;
            if self.phase == Phase::Wake && self.utter.is_none() {
                let len = self.buf.lock().unwrap().len();
                self.utter = Some(len.saturating_sub((WAKE_PREROLL * RATE as f64) as usize));
                self.utter_at = now;
                self.utter_read = false;
                self.early_wake_read = false;
                self.mid_wake_read = false;
            }
        }
        let floor_thresh = self.floor.voice_min().min(SPEECH_LEVEL);
        let speech = if self.needs_voice { self.voice_run >= VOICE_ONSET } else { voice || v > floor_thresh };
        if speech && !matches!(self.phase, Phase::Idle | Phase::Wake | Phase::Speaking) {
            self.spoke = true;
        }
        if !matches!(self.phase, Phase::Holding | Phase::HandsFree) || now - self.level_at < 0.05 {
            return;
        }
        self.level_at = now;
        emit(json!({ "type": "level", "v": (v * 100.0).round() / 100.0 }));
    }

    fn start_speaking(&mut self, now: f64) {
        if matches!(self.phase, Phase::Armed | Phase::Holding | Phase::HandsFree | Phase::Finishing) {
            return;
        }
        if self.phase == Phase::Speaking {
            return;
        }
        let had_source = self.source.is_some();
        if self.phase == Phase::Wake {
            self.utter = None;
            self.utter_read = false;
            self.early_wake_read = false;
            self.mid_wake_read = false;
            self.wake_reading = false;
            self.buf.lock().unwrap().clear();
        }
        if let Some(s) = self.silero.as_mut() {
            s.reset();
        }
        if let Some(o) = self.oww.as_mut() {
            o.reset();
        }
        self.phase = Phase::Speaking;
        if let Ok(mut aec) = self.aec.lock() {
            aec.reset();
        }
        self.aec_active.store(true, Ordering::Relaxed);
        self.take += 1;
        self.speaking_started_at = now;
        self.reverb_settle_until = now + REVERB_SETTLE;
        self.reset_barge_evidence();
        self.barge_probe_at = now;
        self.last_level = now;
        if !had_source && keys::mic_allowed() {
            if let Err(e) = self.open_audio() {
                log(&format!("speaking barge-in mic unavailable: {} ({})", e.detail, e.reason));
                self.aec_active.store(false, Ordering::Relaxed);
                self.phase = Phase::Idle;
                return;
            }
        }
        log(&format!("barge-in: listening with AEC while JARVIS speaks (mode={:?})", self.barge_in_mode));
    }

    fn stop_speaking(&mut self, keep_wake_warm: bool) {
        if self.phase != Phase::Speaking {
            return;
        }
        self.aec_active.store(false, Ordering::Relaxed);
        if let Ok(mut aec) = self.aec.lock() {
            aec.reset();
        }
        let now = self.now();
        self.reset_barge_evidence();
        self.reverb_settle_until = now + REVERB_SETTLE;
        self.buf.lock().unwrap().clear();
        if let Some(s) = self.silero.as_mut() {
            s.reset();
        }
        if let Some(o) = self.oww.as_mut() {
            o.reset();
        }
        // Keep the WASAPI mic stream warm across Speaking -> Wake so the Windows tray mic icon never drops out
        // and the user can immediately say "Hey Jarvis" after a reply with 0 ms device-reopen latency!
        if keep_wake_warm
            && self.wake_on
            && !self.wake_hold
            && self.source.is_some()
            && (self.engine.is_some() || self.oww.is_some())
        {
            self.phase = Phase::Wake;
            self.take += 1;
            self.best.clear();
            self.woke = false;
            self.utter = None;
            self.utter_read = false;
            self.early_wake_read = false;
            self.mid_wake_read = false;
            self.wake_reading = false;
            self.wake_cooldown_until = 0.0;
            self.voice_at = now;
            self.heard_at = now;
            self.emit_wake_state("listening");
            log("barge-in ended -> resumed wake warmly");
            return;
        }
        self.wake_cooldown_until = 0.0;
        self.stop_audio();
        self.phase = Phase::Idle;
    }

    fn tick_speaking(&mut self) {
        // Keep up to 2.0s in Wake barge-in mode so Parakeet wake-probes capture the full phrase;
        // trigger_barge_in trims down to BARGE_PREROLL (400ms) when handing off to HandsFree.
        let keep_secs = if self.barge_in_mode == BargeInMode::Wake && (self.engine.is_some() || self.voice_profile.is_enrolled()) { 2.0 } else { BARGE_PREROLL };
        let keep = (keep_secs * RATE as f64) as usize;
        let mut buf = self.buf.lock().unwrap();
        if buf.len() > keep + RATE as usize / 10 {
            let cut = buf.len() - keep;
            buf.drain(..cut);
        }
    }

    fn trigger_barge_in(&mut self, trigger: &str, now: f64) {
        self.aec_active.store(false, Ordering::Relaxed);
        self.wake_hold = false;
        emit(json!({ "type": "barge_in", "trigger": trigger }));
        // Retain last 400ms pre-roll for voice barge-in, or 200ms after wake word so trailing command starts cleanly.
        let keep_secs = if trigger == "wake" { 0.20 } else { BARGE_PREROLL };
        let keep = (keep_secs * RATE as f64) as usize;
        {
            let mut buf = self.buf.lock().unwrap();
            if buf.len() > keep {
                let cut = buf.len() - keep;
                buf.drain(..cut);
            }
        }
        if let Some(s) = self.silero.as_mut() {
            s.reset();
        }
        if let Some(o) = self.oww.as_mut() {
            o.reset();
        }
        self.woke = trigger == "wake";
        self.wake_words = 0;
        self.barge_run = 0.0;
        self.barge_reading = false;
        self.reverb_settle_until = if trigger == "voice" { 0.0 } else { now + REVERB_SETTLE };
        self.phase = Phase::HandsFree;
        self.nothing_wait = self.default_nothing_wait;
        self.chord_at = now;
        self.take += 1;
        // Only mark spoke=true for voice barge-in; for wake/toggle barge-in, wait for real speech
        // so saying just "Jarvis" to stop TTS never submits an empty WAV to "Transcribing…".
        self.spoke = trigger == "voice";
        self.needs_voice = trigger != "voice";
        self.voice_run = 0.0;
        self.reading = false;
        self.read_len = 0;
        self.heard_len = 0;
        self.best.clear();
        self.last_audio_file = None;
        self.show_listening("barge_in", now);
    }

    fn trigger_neural_wake(&mut self, now: f64) {
        // Keep a tiny 200ms pre-roll after OWW trigger so words right after "Hey Jarvis" are captured.
        let keep = (0.20 * RATE as f64) as usize;
        {
            let mut buf = self.buf.lock().unwrap();
            if buf.len() > keep {
                let cut = buf.len() - keep;
                buf.drain(..cut);
            }
        }
        self.utter = None;
        self.utter_read = false;
        self.early_wake_read = false;
        self.mid_wake_read = false;
        self.wake_reading = false;
        self.woke = true;
        self.wake_words = 0;
        self.phase = Phase::HandsFree;
        self.nothing_wait = self.default_nothing_wait;
        self.chord_at = now;
        self.take += 1;
        self.spoke = false;
        self.needs_voice = false;
        self.reading = false;
        self.read_len = 0;
        self.heard_len = 0;
        self.best.clear();
        self.last_audio_file = None;
        self.show_listening("wake", now);
    }

    fn finalize(&mut self) {
        if self.phase != Phase::Finishing {
            return;
        }
        self.stop_audio();
        self.tail_until = None;
        self.final_until = None;
        self.take += 1;
        self.phase = Phase::Idle;
        let woke = self.woke;
        self.woke = false;
        self.wake_cooldown_until = self.now() + WAKE_COOLDOWN;
        let text = self.best.trim().to_string();
        let audio_file = self.last_audio_file.take();
        let area = self.ink.take();
        if !text.is_empty() || audio_file.is_some() {
            // What was circled on screen while talking rides along with the words.
            let mut msg = json!({ "type": "final", "text": text, "woke": woke });
            if let Some(ref f) = audio_file {
                msg["audio_file"] = json!(f.to_string_lossy());
            }
            if let Some(a) = area {
                msg["area"] = a;
                log("sent what was said, with the circled area");
            }
            emit(msg);
        } else if let Some(f) = area.as_ref().and_then(|a| a["file"].as_str()) {
            // Circled something but said nothing: drop it quietly (no "I didn't hear you").
            let _ = std::fs::remove_file(f);
            log("nothing said, dropped the circled area");
            self.report_empty = false;
        }
        emit(json!({ "type": "state", "state": "idle" }));
        // Listened but got no words: say so instead of closing silently.
        if text.is_empty() && audio_file.is_none() && self.report_empty {
            emit(json!({ "type": "error", "code": "nothing_heard", "spoke": self.voice_at > self.listen_at + 0.05 }));
        }
        self.report_empty = false;
    }

    fn cancel(&mut self) {
        self.stop_audio();
        self.buf.lock().unwrap().clear();
        if let Some(f) = self.last_audio_file.take() {
            let _ = std::fs::remove_file(f);
        }
        self.tail_until = None;
        self.final_until = None;
        self.take += 1;
        self.reading = false;
        self.phase = Phase::Idle;
        self.report_empty = false;
        let now = self.now();
        self.woke = false;
        self.wake_cooldown_until = now + WAKE_COOLDOWN;
        self.ink.clear(now);
        emit(json!({ "type": "state", "state": "idle", "cancelled": true }));
    }

    /// Start listening hands-free without a key press (auto-listen, area snap, or toggle). Ends on a pause or a tap.
    /// Reuses an already-open WASAPI mic stream from Wake or Speaking to avoid a 300ms device reopen gap & tray mic blink!
    fn listen_now(&mut self, wait: Option<f64>) {
        let now = self.now();
        self.wake_cooldown_until = 0.0;
        if matches!(self.phase, Phase::Wake | Phase::Speaking) && self.source.is_some() {
            let from_speaking = self.phase == Phase::Speaking;
            self.aec_active.store(false, Ordering::Relaxed);
            self.buf.lock().unwrap().clear();
            if let Some(s) = self.silero.as_mut() {
                s.reset();
            }
            if let Some(o) = self.oww.as_mut() {
                o.reset();
            }
            self.utter = None;
            self.utter_read = false;
            self.early_wake_read = false;
            self.mid_wake_read = false;
            self.wake_reading = false;
            self.barge_run = 0.0;
            self.barge_reading = false;
            self.reverb_settle_until = if from_speaking { now + REVERB_SETTLE } else { 0.0 };
            self.woke = false;
            self.wake_words = 0;
            self.nothing_wait = wait.unwrap_or(8.0).clamp(3.0, 15.0);
            self.chord_at = now;
            self.best.clear();
            self.last_audio_file = None;
            self.spoke = false;
            self.needs_voice = false;
            self.voice_run = 0.0;
            self.last_level = now;
            self.take += 1;
            self.reading = false;
            self.read_len = 0;
            self.heard_len = 0;
            self.phase = Phase::HandsFree;
            self.blocked = true;
            self.show_listening("handsfree", now);
            return;
        }
        self.stop_wake();
        self.stop_speaking(false);
        if self.phase != Phase::Idle {
            return;
        }
        self.arm(now);
        self.nothing_wait = wait.unwrap_or(8.0).clamp(3.0, 15.0);
        self.phase = Phase::HandsFree;
        self.blocked = true; // the snap shortcut's keys may still be held: don't read them as a tap
        self.show_listening("handsfree", now);
    }

    /// The talk shortcut where the keys can't be watched (`roamies --talk`): the first one starts listening
    /// hands-free, the next one sends what was said (so does a pause).
    fn toggle(&mut self) {
        match self.phase {
            Phase::Idle | Phase::Wake => self.listen_now(None),
            Phase::Speaking => {
                let now = self.now();
                self.trigger_barge_in("toggle", now);
            }
            Phase::Armed | Phase::Holding | Phase::HandsFree => {
                let now = self.now();
                self.end("toggled", now);
                self.finish();
            }
            Phase::Finishing => {}
        }
    }

    /// Roamies saw its show/hide shortcut: that chord press was a shortcut, not a request to talk.
    fn external_cancel(&mut self) {
        if self.phase == Phase::Speaking {
            self.stop_speaking(false);
        } else if matches!(self.phase, Phase::Armed | Phase::Holding | Phase::HandsFree) {
            self.cancel();
        }
        self.blocked = true;
    }

    // ---------- wake word ----------

    fn emit_wake_state(&mut self, state: &'static str) {
        if self.wake_state != state {
            self.wake_state = state;
            emit(json!({ "type": "wake_state", "state": state }));
        }
    }

    fn set_wake(&mut self, on: bool) {
        if on == self.wake_on {
            return;
        }
        self.wake_on = on;
        if on {
            self.wake_drops = 0;
            self.wake_retry_at = 0.0;
        }
        log(&format!("wake word {}", if on { "on" } else { "off" }));
        if !on {
            self.stop_wake();
            self.emit_wake_state("off");
        }
    }

    fn set_wake_hold(&mut self, on: bool) {
        if self.wake_on && on != self.wake_hold {
            log(if on { "wake: paused while Roamies answers" } else { "wake: resumed" });
        }
        self.wake_hold = on;
        if on {
            self.stop_wake();
            if self.wake_on {
                self.emit_wake_state("paused");
            }
        }
    }

    // Never asks for anything: wake listening starts when either Parakeet OR lightweight openWakeWord ONNX is ready.
    fn wake_allowed(&mut self, now: f64) -> bool {
        if !self.wake_on || self.wake_hold || (self.engine.is_none() && self.oww.is_none()) || now < self.wake_cooldown_until || now < self.wake_retry_at {
            return false;
        }
        if !keys::mic_allowed() {
            self.wake_retry_at = now + 5.0;
            self.emit_wake_state("mic_denied");
            return false;
        }
        true
    }

    fn start_wake(&mut self, now: f64) {
        self.wake_started_at = now;
        self.wake_check_at = Some(now + 10.0);
        self.phase = Phase::Wake;
        self.take += 1;
        self.best.clear();
        self.woke = false;
        self.utter = None;
        self.utter_read = false;
        self.early_wake_read = false;
        self.mid_wake_read = false;
        self.wake_reading = false;
        self.voice_at = now;
        self.heard_at = now;
        match self.open_audio() {
            Ok(()) => {
                log("wake: listening");
                self.emit_wake_state("listening");
            }
            Err(e) => {
                log(&format!("wake: couldn't open the mic: {} ({})", e.detail, e.reason));
                self.stop_wake();
                self.back_off_wake(now);
            }
        }
    }

    // Wake listening that stops soon after starting, again and again: wait longer each time (5 s, 30 s, 2 min, 10 min).
    fn back_off_wake(&mut self, now: f64) {
        self.wake_drops = if now - self.wake_started_at < 20.0 { self.wake_drops + 1 } else { 1 };
        let wait = [5.0, 30.0, 120.0, 600.0][(self.wake_drops - 1).min(3)];
        self.wake_retry_at = now + wait;
        self.emit_wake_state("backoff");
        if self.wake_drops > 1 {
            log(&format!("wake: stopped again soon after starting: next try in {wait} s"));
        }
    }

    fn stop_wake(&mut self) {
        if self.phase != Phase::Wake {
            return;
        }
        self.stop_audio();
        self.buf.lock().unwrap().clear();
        self.phase = Phase::Idle;
        self.take += 1; // a wake read still running is dropped
        self.utter = None;
        self.utter_read = false;
        self.early_wake_read = false;
        self.mid_wake_read = false;
        self.wake_reading = false;
        self.best.clear();
    }

    // Reads each thing said quickly (early 0.65s + mid 1.45s streaming probes for continuous speech),
    // and keeps only the last moment of sound while nobody talks.
    fn tick_wake(&mut self, now: f64) {
        if self.wake_check_at.is_some_and(|at| now >= at) {
            self.wake_check_at = None;
            if self.utter.is_none() {
                log(if self.floor.at.is_none() { "wake: no audio frames after 10 s" } else { "wake: audio arriving, no speech detected in 10 s" });
            }
        }
        let quiet = now - self.voice_at >= WAKE_PAUSE;
        if let Some(start) = self.utter {
            let elapsed = now - self.utter_at;
            if !self.utter_read && !self.wake_reading {
                let final_due = quiet || elapsed >= WAKE_LONGEST;
                let early_due = !self.early_wake_read && elapsed >= 0.65;
                let mid_due = self.early_wake_read && !self.mid_wake_read && elapsed >= 1.45;
                if final_due || early_due || mid_due {
                    self.wake_check_at = None;
                    if final_due {
                        self.utter_read = true;
                    } else if early_due {
                        self.early_wake_read = true;
                    } else {
                        self.mid_wake_read = true;
                    }
                    if self.oww.is_none() {
                        if let Some(engine) = &self.engine {
                            let audio = {
                                let buf = self.buf.lock().unwrap();
                                let start_idx = start.min(buf.len());
                                buf[start_idx..].to_vec()
                            };
                            self.wake_reading = engine.send(Job { take: self.take, audio, last: false, wake: true }).is_ok();
                            return;
                        }
                    } else {
                        self.utter_read = true;
                    }
                }
            }
            // Reset once quiet OR once the utterance window has elapsed after a non-matching read, so continuous
            // background noise or prior speech cannot permanently lock out the wake phrase.
            if self.utter_read && !self.wake_reading && (quiet || elapsed >= WAKE_LONGEST) {
                self.utter = None;
                self.utter_read = false;
                self.early_wake_read = false;
                self.mid_wake_read = false;
            }
        }
        // Read and not the phrase (or nothing being said): trim old audio without shredding active unprobed speech.
        if self.utter.is_none() || (self.utter_read && !self.wake_reading) {
            let keep_secs = if self.oww.is_some() { WAKE_KEEP.max(1.30) } else { WAKE_KEEP };
            let keep = (keep_secs * RATE as f64) as usize;
            let mut buf = self.buf.lock().unwrap();
            if buf.len() > keep + RATE as usize / 10 {
                let cut = buf.len() - keep;
                buf.drain(..cut);
            }
        }
    }

    fn on_wake_text(&mut self, take: u64, text: String) {
        if take != self.take {
            return;
        }
        if self.phase == Phase::Speaking {
            if !self.barge_reading || self.barge_in_mode != BargeInMode::Wake {
                return;
            }
            self.barge_reading = false;
            if self.now() < self.reverb_settle_until {
                return;
            }
            let scan = self.wake.scan_barge_in(&text);
            let Some(rest) = scan.rest else {
                if !text.is_empty() {
                    log(&format!("barge-in wake: ignored non-wake speech ({} words)", wake::tokens(&text).len()));
                }
                return;
            };
            log(&format!("barge-in: wake phrase heard during speech (distance {})", scan.distance.unwrap_or(0)));
            let now = self.now();
            self.trigger_barge_in("wake", now);
            self.wake_words = wake::tokens(&text).len().saturating_sub(wake::tokens(&rest).len());
            if !rest.is_empty() {
                self.best = rest;
                self.spoke = true;
                self.needs_voice = false;
                emit(json!({ "type": "partial", "text": self.best }));
            }
            return;
        }
        if self.phase != Phase::Wake {
            return;
        }
        self.wake_reading = false;
        let scan = self.wake.scan(&text);
        let Some(rest) = scan.rest else {
            if text.is_empty() {
                // Repeated background peaks can prevent a full pause forever after an empty read (upstream v0.1.64).
                self.utter = None;
                self.utter_read = false;
                self.early_wake_read = false;
                self.mid_wake_read = false;
                log("wake: no words in audio, listening again");
            } else {
                log(&format!("wake: heard {} words, not the phrase", wake::tokens(&text).len()));
            }
            return;
        };
        log(&format!("wake: heard the phrase (distance {})", scan.distance.unwrap_or(0)));
        let now = self.now();
        // Same mic, same buffer from where the phrase began: the rest of the sentence is already the take's start.
        let start = self.utter.take().unwrap_or(0);
        {
            let mut buf = self.buf.lock().unwrap();
            let cut = start.min(buf.len());
            buf.drain(..cut);
        }
        self.woke = true;
        self.wake_words = wake::tokens(&text).len().saturating_sub(wake::tokens(&rest).len());
        self.phase = Phase::HandsFree;
        self.nothing_wait = self.default_nothing_wait;
        self.chord_at = now;
        self.take += 1;
        self.spoke = true;
        self.reading = false;
        self.read_len = 0;
        self.heard_len = 0;
        self.best = rest;
        self.show_listening("wake", now);
    }

    /// Returns true when Roamies has gone (stdin closed) and the helper should exit.
    fn handle(&mut self, ev: Ev) -> bool {
        match ev {
            Ev::Cmd(msg) => match msg.get("cmd").and_then(Value::as_str) {
                Some("cancel") => self.external_cancel(),
                Some("listen") => {
                    self.listen_now(msg.get("wait").and_then(Value::as_f64));
                    self.needs_voice = true;
                }
                Some("toggle") => self.toggle(),
                // The panel's mic picker: the list, and a pick (a name from it; none or "" is the default), used from the
                // next time the mic opens.
                Some("mics") => emit(audio::mics()),
                Some("mic") => {
                    let id = msg.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned);
                    log(&format!("mic: {}", id.as_deref().unwrap_or("default")));
                    let mut chosen = audio::CHOSEN.lock().unwrap();
                    if *chosen != id {
                        *chosen = id;
                        drop(chosen);
                        self.stop_wake(); // wake listening starts again on the new mic
                        self.stop_speaking(false);
                    }
                }
                Some("wake") => self.set_wake(msg.get("on").and_then(Value::as_bool) == Some(true)),
                Some("wake_name") => {
                    let ok = self.wake.set_name(msg.get("word").and_then(Value::as_str));
                    log(if !ok { "wake name refused" } else if self.wake.custom().is_some() { "wake name: custom" } else { "wake name: Roamies" });
                }
                // Roamies is answering or speaking: don't listen for the phrase (it mustn't wake itself).
                Some("wake_hold") => self.set_wake_hold(msg.get("on").and_then(Value::as_bool) == Some(true)),
                Some("barge_in_mode") => {
                    if let Some(m) = msg.get("mode").and_then(Value::as_str) {
                        let mode = BargeInMode::from_str(m);
                        if self.phase == Phase::Speaking && mode != self.barge_in_mode {
                            self.take += 1;
                            self.reset_barge_evidence();
                            if let Some(s) = self.silero.as_mut() { s.reset(); }
                            if let Some(o) = self.oww.as_mut() { o.reset(); }
                        }
                        self.barge_in_mode = mode;
                        log(&format!("barge_in_mode: {:?}", self.barge_in_mode));
                    }
                }
                // Speaker barge-in mode: keep AEC mic active while TTS plays so user can interrupt mid-sentence.
                Some("speaking") => {
                    let on = msg.get("on").and_then(Value::as_bool) == Some(true);
                    let barge_in = msg.get("barge_in").and_then(Value::as_bool).unwrap_or(true);
                    if let Some(m) = msg.get("mode").and_then(Value::as_str) {
                        self.barge_in_mode = BargeInMode::from_str(m);
                    }
                    let now = self.now();
                    if on && barge_in && self.barge_in_mode != BargeInMode::Off {
                        self.start_speaking(now);
                    } else {
                        self.stop_speaking(true);
                    }
                }
                Some("load_wake_models") => {
                    if let Some(dir) = msg.get("dir").and_then(Value::as_str) {
                        self.load_wake_models(Path::new(dir));
                        if let Some(oww) = self.oww.as_mut() {
                            oww.set_threshold((0.72 - 0.32 * self.floor.sensitivity) as f32);
                        }
                        emit(json!({
                            "type": "wake_models",
                            "silero_vad": self.silero.is_some(),
                            "open_wake_word": self.oww.is_some()
                        }));
                    }
                }
                Some("sensitivity") => {
                    if let Some(val) = msg.get("value").and_then(Value::as_f64) {
                        self.floor.set_sensitivity(val);
                        if let Some(oww) = self.oww.as_mut() {
                            oww.set_threshold((0.72 - 0.32 * val) as f32);
                        }
                        log(&format!("mic sensitivity: {:.2}", self.floor.sensitivity));
                    }
                }
                Some("timeouts") => {
                    if let Some(pause) = msg.get("pause").and_then(Value::as_f64) {
                        self.pause_ends = pause.clamp(0.6, 4.0);
                    }
                    if let Some(wait) = msg.get("wait").and_then(Value::as_f64) {
                        self.default_nothing_wait = wait.clamp(3.0, 15.0);
                    }
                    log(&format!("timeouts: pause={:.1}s wait={:.1}s", self.pause_ends, self.default_nothing_wait));
                }
                Some("cloud_stt") => {
                    self.cloud_stt = msg.get("on").and_then(Value::as_bool) == Some(true);
                    log(&format!("cloud_stt: {}", if self.cloud_stt { "on" } else { "off" }));
                }
                Some("voice_strictness") => {
                    if let Some(val) = msg.get("value").and_then(Value::as_f64) {
                        self.voice_profile.set_strictness(val as f32);
                        if let Some(ref p) = self.voice_profile_path {
                            if self.voice_profile.is_enrolled() {
                                let _ = self.voice_profile.save_file(p);
                            }
                        }
                        log(&format!("voice_strictness: {:.2}", self.voice_profile.strictness()));
                    }
                }
                Some("voice_enroll") => {
                    match msg.get("action").and_then(Value::as_str) {
                        Some("clear") => {
                            self.enroll_remaining = 0;
                            self.voice_profile.clear(self.voice_profile_path.as_deref());
                            log("voice profile cleared");
                            self.emit_voice_profile("Voice calibration cleared.");
                        }
                        _ => {
                            if self.oww.is_none() {
                                self.enroll_remaining = 0;
                                log("voice profile enrollment skipped: Neural Wake Pack (openWakeWord) not loaded");
                                self.emit_voice_profile("Install and activate the Neural Wake Pack first to calibrate your voice.");
                            } else {
                                let target = msg.get("samples").and_then(Value::as_u64).unwrap_or(3).clamp(1, 5) as usize;
                                self.enroll_target = target;
                                self.enroll_remaining = target as u8;
                                self.voice_profile.start_enrollment();
                                if !self.wake_on {
                                    self.set_wake(true);
                                }
                                log(&format!("voice profile enrollment started ({target} samples)"));
                                self.emit_voice_profile(&format!("Say \"Hey JARVIS\" {target} times clearly into your mic…"));
                            }
                        }
                    }
                }
                Some("chord") => {
                    let mods: Vec<String> = msg.get("mods").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()).unwrap_or_default();
                    self.set_chord(&mods);
                }
                // Muting the speakers while listening is macOS-only for now.
                _ => {}
            },
            Ev::StdinClosed => return true,
            Ev::Level(v) => self.on_level(v),
            Ev::AudioChunk { level, samples } => self.on_audio_chunk(level, &samples),
            Ev::AudioFailed(e) => {
                let detail = e.detail.to_ascii_lowercase();
                let stream_invalidated = detail.contains("-2004287484")
                    || detail.contains("88890004") || detail.contains("invalidated");
                let device_invalidated = e.reason == "lost" || stream_invalidated;
                log(&format!("audio stream: {} ({})", e.detail, e.reason));
                if self.phase == Phase::Wake {
                    self.stop_wake();
                    let now = self.now();
                    if device_invalidated && self.wake_drops < 3 {
                        // Windows Intel Smart Sound / Bluetooth headset renegotiation: fast silent 300 ms reopen (capped at 3).
                        self.wake_drops = self.wake_drops.saturating_add(1);
                        self.wake_retry_at = now + 0.30;
                    } else {
                        self.back_off_wake(now);
                    }
                } else if self.phase == Phase::Speaking {
                    let now = self.now();
                    if device_invalidated {
                        self.stop_audio();
                        self.aec_active.store(true, Ordering::Relaxed);
                        self.take += 1;
                        self.reset_barge_evidence();
                        self.reverb_settle_until = now + REVERB_SETTLE;
                        if self.open_audio().is_err() {
                            self.stop_speaking(false);
                            self.wake_cooldown_until = now + 2.0;
                        }
                    } else {
                        self.stop_speaking(false);
                        self.wake_cooldown_until = now + 2.0;
                    }
                } else if matches!(self.phase, Phase::Armed | Phase::Holding | Phase::HandsFree) {
                    // A disconnected input must end the take, not silently switch microphones.
                    if stream_invalidated {
                        self.stop_audio();
                        if self.open_audio().is_ok() {
                            log("audio stream: reopened active take after device invalidation");
                            return false;
                        }
                    }
                    if !stream_invalidated {
                        emit(mic_error(&e));
                    }
                    self.cancel();
                }
            }
            Ev::Text { take, text, wake: true, .. } => self.on_wake_text(take, text),
            Ev::Text { take, text, last, wake: false } => self.on_text(take, text, last),
            Ev::EngineFailed(e) => {
                self.engine = None;
                self.engine_error = Some(e);
            }
        }
        false
    }
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--perms") {
        emit(json!({ "type": "perms", "mic": if keys::mic_allowed() { "granted" } else { "denied" }, "input": audio::has_input() }));
        return;
    }
    if args.iter().any(|a| a == "--devices") {
        let mut v = audio::devices();
        v["mic_allowed"] = json!(keys::mic_allowed());
        emit(v);
        return;
    }
    onnx::set_path(arg(&args, "--ort").map(PathBuf::from));
    if args.iter().any(|a| a == "--test-ort") {
        match onnx::self_check() {
            Ok(v) => emit(v),
            Err(e) => {
                emit(json!({ "type": "ort", "ok": false, "error": e }));
                std::process::exit(1);
            }
        }
        return;
    }
    let model = arg(&args, "--model").map(PathBuf::from);
    let wake_models = arg(&args, "--wake-models").map(PathBuf::from);
    let voice_profile = arg(&args, "--voice-profile").map(PathBuf::from);
    let no_model = args.iter().any(|a| a == "--no-model");
    // Cursor positions and captures in real pixels on every monitor (ink.rs turns them into screen points).
    #[cfg(windows)]
    // SAFETY: a plain call at startup, before any window or thread exists.
    unsafe {
        windows_sys::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows_sys::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }

    if let Some(wav) = arg(&args, "--transcribe") {
        let dir = model.expect("--transcribe needs --model <dir>");
        let mut asr = load_model(&dir).unwrap_or_else(|e| panic!("model: {e}"));
        let (samples, rate) = audio::read_wav(Path::new(&wav)).unwrap_or_else(|e| panic!("{wav}: {e}"));
        let t0 = Instant::now();
        let text = transcribe(&mut asr, samples.clone());
        emit(json!({ "text": text, "seconds": (t0.elapsed().as_secs_f64() * 100.0).round() / 100.0, "audio": samples.len() as f64 / rate as f64 }));
        return;
    }

    let (tx, rx): (SyncSender<Ev>, Receiver<Ev>) = mpsc::sync_channel(512);
    let (engine, engine_thread) = if no_model {
        log("low-RAM cloud-only mode: skipping local Parakeet model load");
        (None, None)
    } else {
        match &model {
            Some(dir) if model_present(dir) => {
                let (jobs, handle) = spawn_engine(dir.clone(), tx.clone());
                (Some(jobs), Some(handle))
            }
            _ => {
                log("speech model not downloaded yet");
                (None, None)
            }
        }
    };
    let mut voice = Voice::new(engine, arg(&args, "--test-audio").map(PathBuf::from), tx.clone());
    if let Some(ref wdir) = wake_models {
        voice.load_wake_models(wdir);
    }
    if let Some(vp_path) = voice_profile {
        voice.load_voice_profile(vp_path);
        voice.emit_voice_profile("");
    }
    if no_model || args.iter().any(|a| a == "--cloud-stt") {
        voice.cloud_stt = true;
    }
    if args.iter().any(|a| a == "--wake") {
        voice.set_wake(true);
    }
    if let Some(c) = arg(&args, "--chord") {
        voice.set_chord(&c.split(',').map(str::to_owned).collect::<Vec<_>>());
    }

    let stdin_tx = tx.clone();
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                let _ = stdin_tx.send(Ev::Cmd(v));
            }
        }
        let _ = stdin_tx.send(Ev::StdinClosed);
    });

    emit(json!({
        "type": "ready",
        "engine": "parakeet",
        "model": voice.engine.is_some(),
        "silero_vad": voice.silero.is_some(),
        "open_wake_word": voice.oww.is_some()
    }));
    loop {
        let wait_ms = if matches!(voice.phase, Phase::Idle | Phase::Wake) { 32 } else { 16 };
        let quit = match rx.recv_timeout(Duration::from_millis(wait_ms)) {
            Ok(ev) => {
                let mut quit = voice.handle(ev);
                while let Ok(ev) = rx.try_recv() {
                    quit |= voice.handle(ev);
                }
                quit
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => true,
        };
        if quit {
            break;
        }
        voice.tick();
    }
    // Let the engine thread finish (a model still loading included) before exiting: tearing ONNX Runtime
    // down under it crashes.
    drop(voice);
    if let Some(h) = engine_thread {
        let _ = h.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A Voice with a stand-in engine (the test reads its jobs) and a short WAV in place of the microphone.
    fn voice() -> (Voice, Receiver<Job>, PathBuf) {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let wav = std::env::temp_dir().join(format!("roamies-voice-test-{}-{}.wav", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        let spec = hound::WavSpec { channels: 1, sample_rate: RATE, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(&wav, spec).expect("test wav");
        for i in 0..RATE / 2 {
            w.write_sample(((i as f32 * 0.2).sin() * 8000.0) as i16).expect("sample");
        }
        w.finalize().expect("wav written");
        let (jobs, jrx) = mpsc::channel();
        let (tx, _events) = mpsc::sync_channel(512);
        (Voice::new(Some(jobs), Some(wav.clone()), tx), jrx, wav)
    }

    #[test]
    fn toggle_starts_a_take_and_the_next_one_sends_it() {
        let (mut v, jobs, wav) = voice();
        v.toggle();
        assert_eq!(v.phase, Phase::HandsFree, "the first toggle listens hands-free");
        assert!(v.source.is_some(), "the microphone is on");
        v.on_level(0.5);
        v.on_text(v.take, "hello there".into(), false);
        v.toggle();
        assert_eq!(v.phase, Phase::Finishing, "the second toggle ends the take");
        v.toggle();
        assert_eq!(v.phase, Phase::Finishing, "a third one while it finishes changes nothing");
        // The mic's tail is over: the whole take goes for one last read.
        v.tail_until = Some(0.0);
        v.tick();
        let job = jobs.try_recv().expect("a closing read");
        assert!(job.last && job.take == v.take);
        assert!(v.source.is_none(), "the microphone is off");
        v.on_text(job.take, "hello there friend".into(), true);
        assert_eq!(v.phase, Phase::Idle);
        assert_eq!(v.best, "hello there friend");
        // And it's ready to go again.
        v.toggle();
        assert_eq!(v.phase, Phase::HandsFree);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn steady_background_noise_stops_counting_as_a_voice() {
        // Regression (#64): a fan or TV at a steady level kept a hands-free take open until its 60 s limit.
        let mut f = NoiseFloor::default();
        let mut t = 0.0;
        let mut voiced = 0;
        for i in 0..400 {
            t += 0.01;
            if f.is_voice(0.45 + if i % 2 == 0 { 0.03 } else { -0.03 }, t) && i > 4 {
                voiced += 1;
            }
        }
        assert_eq!(voiced, 0, "steady noise is the floor, not a voice");
        assert!(f.is_voice(0.8, t + 0.01), "speech well above the noise still counts");
        // Speech in a quiet room: from the first dip between words, every word counts.
        let mut q = NoiseFloor::default();
        let mut t = 0.0;
        let (mut spoken, mut voiced) = (0, 0);
        for i in 0..300 {
            t += 0.01;
            let v = if i % 30 < 22 { 0.6 } else { 0.05 };
            let voice = q.is_voice(v, t);
            if i >= 30 && v > 0.5 {
                spoken += 1;
                voiced += voice as u32;
            }
        }
        assert_eq!(voiced, spoken, "a voice over a quiet room counts throughout");
        assert!(!NoiseFloor::default().is_voice(0.19, 0.0), "never below the old fixed bar");
    }

    #[test]
    fn a_hands_free_take_ends_when_no_new_words_come() {
        let (mut v, _jobs, wav) = voice();
        v.toggle();
        v.on_level(0.5);
        v.read_len = RATE as usize * 2;
        v.on_text(v.take, "turn on the".into(), false);
        assert_eq!(v.heard_len, RATE as usize * 2);
        // More sound, but a re-read that only changes punctuation or case isn't new words.
        v.read_len = RATE as usize * 5;
        v.on_text(v.take, "Turn on the.".into(), false);
        assert_eq!(v.heard_len, RATE as usize * 2);
        v.voice_at = v.now();
        v.heard_at = v.now();
        v.tick();
        assert_eq!(v.phase, Phase::HandsFree, "3 s without new words: still listening");
        v.read_len = RATE as usize * 7;
        v.tick();
        assert_eq!(v.phase, Phase::Finishing, "5 s of sound without new words ends it, noise or not");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn the_mic_list_names_each_mic_once() {
        let names = ["USB Mic", "Built-in", "USB Mic", "", "Headset"].map(String::from);
        assert_eq!(audio::unique(names), ["USB Mic", "Built-in", "Headset"]);
    }

    #[test]
    fn words_ignores_case_and_punctuation() {
        assert_eq!(words("Turn on the, lights."), "turn on the lights");
        assert_eq!(words("  Hello   there "), words("hello there!"));
        assert_ne!(words("hello there"), words("hello there friend"));
    }

    #[test]
    fn toggle_without_a_speech_model_stays_idle() {
        let (tx, _events) = mpsc::sync_channel(64);
        let mut v = Voice::new(None, None, tx);
        v.toggle();
        assert_eq!(v.phase, Phase::Idle);
        assert!(v.source.is_none());
    }

    #[test]
    fn a_click_while_auto_listening_is_not_speech() {
        // Regression (#131): one loud blip opened the take for reading, Parakeet made "Yeah" of it, and that was
        // answered and listened after again, round and round.
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "listen", "wait": 8 })));
        assert_eq!(v.phase, Phase::HandsFree);
        assert!(v.needs_voice, "the app opened this take, not a key");
        let mut t = v.last_level;
        let mut play = |v: &mut Voice, level: f64, n: usize| {
            for _ in 0..n {
                t += 0.01;
                v.level_reading(level, t);
            }
        };
        play(&mut v, 0.05, 30); // a quiet room
        play(&mut v, 0.9, 5); // a 50 ms click
        play(&mut v, 0.05, 30);
        play(&mut v, 0.9, 5); // and another
        play(&mut v, 0.05, 30);
        assert!(!v.spoke, "clicks aren't speech, so nothing is read");
        play(&mut v, 0.7, 25); // a word
        assert!(v.spoke, "a voice that stays up is");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn a_toggled_take_with_nothing_said_ends_without_a_read() {
        let (mut v, jobs, wav) = voice();
        v.toggle();
        v.toggle();
        v.tail_until = Some(0.0);
        v.tick();
        assert!(jobs.try_recv().is_err(), "silence isn't read (Parakeet makes words up from it)");
        assert_eq!(v.phase, Phase::Idle);
        let _ = std::fs::remove_file(wav);
    }

    fn wake_cmd(v: &mut Voice, cmd: &str, on: bool) {
        v.handle(Ev::Cmd(json!({ "cmd": cmd, "on": on })));
    }

    // Wake listening with something said: the voice starts, then it's been going long enough to be read.
    fn heard_something(v: &mut Voice, jobs: &Receiver<Job>) -> Job {
        v.floor = NoiseFloor::default(); // a quiet room
        v.on_level(0.6);
        assert!(v.utter.is_some(), "a voice marks the start of what's said");
        v.utter_at -= WAKE_LONGEST;
        v.tick();
        let job = jobs.try_recv().expect("one wake read");
        assert!(job.wake && !job.last);
        v.tick();
        assert!(jobs.try_recv().is_err(), "one read per thing said, and one at a time");
        job
    }

    #[test]
    fn the_wake_phrase_starts_a_hands_free_take_without_itself() {
        let (mut v, jobs, wav) = voice();
        v.tick();
        assert_eq!(v.phase, Phase::Idle, "the wake word is off: the mic stays closed");
        assert!(v.source.is_none());
        wake_cmd(&mut v, "wake", true);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        assert!(v.source.is_some(), "the mic is open for the phrase");
        let job = heard_something(&mut v, &jobs);
        v.handle(Ev::Text { take: job.take, text: "Hey Roamies, what time".into(), last: false, wake: true });
        assert_eq!(v.phase, Phase::HandsFree);
        assert!(v.woke);
        assert_eq!(v.best, "what time");
        assert!(v.source.is_some(), "the same mic carries on into the take");
        // Live reads cover the phrase too; it comes off, also when a later reading of it no longer matches.
        v.on_text(v.take, "Hey Roamies, what time is it".into(), false);
        assert_eq!(v.best, "what time is it");
        v.toggle();
        v.tail_until = Some(0.0);
        v.tick();
        let last = jobs.try_recv().expect("a closing read");
        assert!(last.last && !last.wake);
        v.on_text(last.take, "Hey Romy's, what time is it?".into(), true);
        assert_eq!(v.phase, Phase::Idle);
        assert_eq!(v.best, "what time is it?", "the final text is only the request");
        assert!(!v.woke);
        v.tick();
        assert_eq!(v.phase, Phase::Idle, "a short rest after a take before listening again");
        v.wake_cooldown_until = 0.0;
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn other_talk_keeps_listening_for_the_phrase() {
        let (mut v, jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        let job = heard_something(&mut v, &jobs);
        v.handle(Ev::Text { take: job.take, text: "so I told him hey Roamies".into(), last: false, wake: true });
        assert_eq!(v.phase, Phase::Wake, "not at the start: no take");
        assert!(!v.wake_reading);
        // Once it's quiet, the next thing said gets its own read; meanwhile only the last moment of sound is kept.
        v.voice_at -= WAKE_PAUSE;
        v.buf.lock().unwrap().extend(vec![0.0; RATE as usize * 3]);
        v.tick();
        assert!(v.utter.is_none());
        assert!(v.buf.lock().unwrap().len() <= (WAKE_KEEP * RATE as f64) as usize + RATE as usize / 10);
        heard_something(&mut v, &jobs);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn holding_the_wake_word_closes_the_mic_and_drops_its_read() {
        let (mut v, jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        let job = heard_something(&mut v, &jobs);
        wake_cmd(&mut v, "wake_hold", true);
        assert_eq!(v.phase, Phase::Idle);
        assert!(v.source.is_none(), "the mic is off while Roamies answers");
        v.handle(Ev::Text { take: job.take, text: "Hey Roamies".into(), last: false, wake: true });
        v.tick();
        assert_eq!(v.phase, Phase::Idle, "the read that was under way doesn't wake it");
        wake_cmd(&mut v, "wake_hold", false);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        wake_cmd(&mut v, "wake", false);
        assert_eq!(v.phase, Phase::Idle);
        assert!(v.source.is_none());
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn the_talk_chord_during_wake_listening_starts_a_normal_take() {
        let (mut v, _jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        let now = v.now();
        v.tick_keys(now, keys::Held { mods: v.chord, altgr: false });
        assert_eq!(v.phase, Phase::Armed);
        assert!(v.source.is_some(), "the mic opened again for the take");
        assert!(!v.woke);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn wake_listening_backs_off_when_the_mic_keeps_failing() {
        let (mut v, _jobs, wav) = voice();
        let waits: Vec<f64> = (0..5)
            .map(|_| {
                v.wake_started_at = 100.0;
                v.back_off_wake(101.0);
                v.wake_retry_at - 101.0
            })
            .collect();
        assert_eq!(waits, [5.0, 30.0, 120.0, 600.0, 600.0]);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn a_mic_error_tells_the_app_why() {
        let v = mic_error(&MicError::new("busy", "device in use"));
        assert_eq!(v["code"], "no_input", "the code older app builds already handle");
        assert_eq!(v["reason"], "busy");
        assert_eq!(v["message"], "device in use");
    }

    #[test]
    fn losing_the_mic_mid_take_ends_it_and_idle_ignores_it() {
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::AudioFailed(MicError::new("lost", "unplugged")));
        assert_eq!(v.phase, Phase::Idle, "nothing to end while idle");
        v.toggle();
        assert_eq!(v.phase, Phase::HandsFree);
        v.handle(Ev::AudioFailed(MicError::new("lost", "unplugged")));
        assert_eq!(v.phase, Phase::Idle, "the take ends");
        assert!(v.source.is_none(), "the microphone is off");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn continuous_noise_after_non_wake_read_does_not_lock_out_wake() {
        let (mut v, jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "wake_name", "word": "Jarvis" })));
        wake_cmd(&mut v, "wake", true);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        assert_eq!(v.wake_state, "listening");
        // First utterance is non-wake speech and does not have a 0.7s silent gap after it.
        let job = heard_something(&mut v, &jobs);
        v.handle(Ev::Text { take: job.take, text: "just talking in the room".into(), last: false, wake: true });
        assert_eq!(v.phase, Phase::Wake);
        // Voice stays active (no 0.7s silence), yet utter_at >= WAKE_LONGEST elapsed -> utter must reset!
        v.voice_at = v.now();
        v.tick();
        assert!(v.utter.is_none(), "utter must reset after WAKE_LONGEST even without a silent gap");
        // Now "Hey Jarvis" immediately starts a new wake read and wakes it.
        let job2 = heard_something(&mut v, &jobs);
        v.handle(Ev::Text { take: job2.take, text: "Hey Jarvis, check my email".into(), last: false, wake: true });
        assert_eq!(v.phase, Phase::HandsFree);
        assert_eq!(v.best, "check my email");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn configurable_mic_sensitivity_changes_voice_threshold() {
        let (mut v, _jobs, wav) = voice();
        // At default sensitivity 0.5, a quiet 0.16 reading is below VOICE (0.20).
        v.floor = NoiseFloor::default();
        assert!(!v.floor.is_voice(0.16, 1.0));
        // Raising sensitivity to 1.0 lowers voice_min to 0.12 so quiet mics trigger.
        v.handle(Ev::Cmd(json!({ "cmd": "sensitivity", "value": 1.0 })));
        v.floor.at = None;
        assert!(v.floor.is_voice(0.16, 2.0));
        // Lowering sensitivity to 0.0 raises voice_min to 0.28 for noisy rooms.
        v.handle(Ev::Cmd(json!({ "cmd": "sensitivity", "value": 0.0 })));
        v.floor.at = None;
        assert!(!v.floor.is_voice(0.24, 3.0));
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn configurable_timeouts_control_hands_free_pause_and_wait() {
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "timeouts", "pause": 2.5, "wait": 12.0 })));
        assert_eq!(v.pause_ends, 2.5);
        assert_eq!(v.default_nothing_wait, 12.0);
        // Out-of-range values are clamped safely.
        v.handle(Ev::Cmd(json!({ "cmd": "timeouts", "pause": 0.1, "wait": 99.0 })));
        assert_eq!(v.pause_ends, 0.6);
        assert_eq!(v.default_nothing_wait, 15.0);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn open_audio_preserves_user_mic_sensitivity() {
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "sensitivity", "value": 0.95 })));
        v.open_audio().expect("open test wav");
        assert!((v.floor.sensitivity - 0.95).abs() < 1e-6, "open_audio must NOT erase user sensitivity");
        assert_eq!(v.floor.level, 0.0, "floor baseline resets cleanly on reopen");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn jarvis_phonetic_aliases_wake_cleanly() {
        let mut w = wake::WakeWord::default();
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.match_rest("Hey Jarvis open YouTube").as_deref(), Some("open YouTube"));
        assert_eq!(w.match_rest("Hey Jervis check my mail").as_deref(), Some("check my mail"));
        assert_eq!(w.match_rest("Okay Charvis what time is it").as_deref(), Some("what time is it"));
        // Still requires a greeting word so normal sentences do not false-trigger.
        assert_eq!(w.match_rest("I built Jarvis yesterday"), None);
    }

    #[test]
    fn low_ram_cloud_stt_works_without_local_model() {
        let (tx, _events) = mpsc::sync_channel(64);
        let wav = std::env::temp_dir().join(format!("roamies-voice-cloud-{}.wav", std::process::id()));
        let spec = hound::WavSpec { channels: 1, sample_rate: RATE, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(&wav, spec).expect("test wav");
        for i in 0..RATE / 2 {
            w.write_sample(((i as f32 * 0.2).sin() * 8000.0) as i16).expect("sample");
        }
        w.finalize().expect("wav written");
        let mut v = Voice::new(None, Some(wav.clone()), tx);
        v.handle(Ev::Cmd(json!({ "cmd": "cloud_stt", "on": true })));
        v.toggle();
        assert_eq!(v.phase, Phase::HandsFree, "cloud_stt listens hands-free even with no local Parakeet model");
        v.buf.lock().unwrap().extend(vec![0.1f32; RATE as usize / 2]);
        v.spoke = true;
        v.toggle();
        assert_eq!(v.phase, Phase::Finishing);
        v.close_take(v.now());
        assert_eq!(v.phase, Phase::Idle, "cloud_stt finalizes immediately with WAV clip without waiting on local model");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn stale_last_job_never_hijacks_newer_take() {
        let jobs = vec![
            Job { take: 1, audio: vec![0.1; 10], last: true, wake: false },
            Job { take: 2, audio: vec![0.2; 10], last: false, wake: false },
        ];
        let picked = select_next_job(jobs);
        assert_eq!(picked.take, 2, "must ignore stale closing job from take 1 when take 2 is queued");
        assert!(!picked.last);
    }

    #[test]
    fn hybrid_cloud_stt_finalizes_even_when_local_engine_loaded() {
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "cloud_stt", "on": true })));
        v.toggle();
        assert_eq!(v.phase, Phase::HandsFree);
        v.spoke = true;
        v.voice_at = v.now() - (v.pause_ends + 0.2);
        // best is still empty (e.g., local engine hasn't returned yet), yet cloud_stt + pause must finalize!
        v.tick();
        assert_eq!(v.phase, Phase::Finishing, "hybrid cloud_stt must finalize after pause even if local engine is loaded");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn speaking_barge_in_transitions_to_handsfree_preserving_preroll() {
        let (mut v, _jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true, "mode": "voice" })));
        assert_eq!(v.phase, Phase::Speaking);
        assert!(v.source.is_some());
        v.buf.lock().unwrap().extend(vec![0.25f32; RATE as usize]); // 1.0s audio
        // Simulate past the 350ms settle window + sustained human speech >= 260ms
        v.speaking_started_at = v.now() - 1.0;
        let mut t = v.now();
        v.last_level = t;
        for _ in 0..35 {
            t += 0.01;
            v.level_reading_with_vad(0.75, t, Some(0.85));
            if v.phase == Phase::HandsFree {
                break;
            }
        }
        assert_eq!(v.phase, Phase::HandsFree, "sustained human speech during TTS must barge in to HandsFree in voice mode");
        assert!(v.spoke);
        let kept = v.buf.lock().unwrap().len();
        assert!(kept <= (BARGE_PREROLL * RATE as f64) as usize + 1024 && kept > 0, "must preserve ~400ms pre-roll (got {kept})");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn wake_punctuation_between_greeting_and_custom_name() {
        let mut w = wake::WakeWord::default();
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.match_rest("Hey. Jarvis, draw the blackboard").as_deref(), Some("draw the blackboard"));
        assert_eq!(w.match_rest("Hey! Jarvis open Moodle").as_deref(), Some("open Moodle"));
        assert_eq!(w.match_rest("Okay? Jaris check time").as_deref(), Some("check time"));
    }

    #[test]
    fn speaking_ends_warmly_back_to_wake_without_closing_mic() {
        let (mut v, _jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        assert!(v.source.is_some());
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true })));
        assert_eq!(v.phase, Phase::Speaking);
        assert!(v.source.is_some());
        // Speech ends -> must transition warmly back to Phase::Wake without dropping mic!
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": false, "barge_in": false })));
        assert_eq!(v.phase, Phase::Wake, "speaking=false must resume Wake warmly when wake_on");
        assert!(v.source.is_some(), "mic stream must remain open with zero tray drop-out");
        assert_eq!(v.wake_state, "listening");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn listen_now_reuses_warm_mic_from_wake_or_speaking() {
        let (mut v, _jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true })));
        assert_eq!(v.phase, Phase::Speaking);
        assert!(v.source.is_some());
        // Auto-listen fires right after speaking -> reuses warm mic straight into HandsFree!
        v.handle(Ev::Cmd(json!({ "cmd": "listen", "wait": 12.0 })));
        assert_eq!(v.phase, Phase::HandsFree);
        assert!(v.source.is_some());
        assert_eq!(v.nothing_wait, 12.0);
        assert!(v.needs_voice);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn wake_cooldown_never_suppresses_listen_now_or_post_reply_rearm() {
        let (mut v, _jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.wake_cooldown_until = v.now() + 10.0;
        // Explicit listen_now must bypass & clear WAKE_COOLDOWN immediately!
        v.handle(Ev::Cmd(json!({ "cmd": "listen", "wait": 9.0 })));
        assert_eq!(v.phase, Phase::HandsFree);
        assert_eq!(v.wake_cooldown_until, 0.0);
        // Post-reply speaking=false also clears WAKE_COOLDOWN so wake re-arms immediately
        v.cancel();
        v.wake_cooldown_until = v.now() + 10.0;
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true })));
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": false, "barge_in": false })));
        assert_eq!(v.phase, Phase::Wake);
        assert_eq!(v.wake_cooldown_until, 0.0);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn mid_utterance_wake_probe_fires_at_1_45s() {
        let (mut v, jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        assert_eq!(v.phase, Phase::Wake);
        v.buf.lock().unwrap().extend(vec![0.1f32; RATE as usize * 2]);
        let now = v.now();
        v.utter = Some(0);
        v.utter_at = now - 0.70;
        v.voice_at = now;
        v.tick_wake(now);
        assert!(v.early_wake_read, "early 0.65s wake probe should fire");
        let j1 = jobs.try_recv().expect("early wake job");
        assert!(j1.wake);
        // Simulate non-matching early probe result, then continuous speech reaches 1.50s
        v.on_wake_text(j1.take, "um background".into());
        assert!(!v.wake_reading);
        v.utter_at = now - 1.50;
        v.voice_at = now;
        v.tick_wake(now);
        assert!(v.mid_wake_read, "mid 1.45s wake probe should fire for continuous speech");
        let j2 = jobs.try_recv().expect("mid wake job");
        assert!(j2.wake);
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn default_wake_barge_in_ignores_loud_room_noise_and_interrupts_on_jarvis() {
        let (mut v, jobs, wav) = voice();
        v.handle(Ev::Cmd(json!({ "cmd": "wake_name", "word": "Jarvis" })));
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true })));
        assert_eq!(v.phase, Phase::Speaking);
        assert_eq!(v.barge_in_mode, BargeInMode::Wake);
        v.buf.lock().unwrap().extend(vec![0.25f32; RATE as usize]);
        v.speaking_started_at = v.now() - 1.0;
        v.reverb_settle_until = 0.0;
        v.barge_probe_at = v.now() - 1.0;
        v.barge_samples = RATE as usize;
        let mut t = v.now();
        v.last_level = t;
        for _ in 0..40 {
            t += 0.01;
            v.note_barge_frame(t, Some(0.92));
            v.level_reading_with_vad(0.85, t, Some(0.92));
        }
        // Loud non-wake noise must NOT directly barge into HandsFree!
        assert_eq!(v.phase, Phase::Speaking, "default Wake mode must NEVER interrupt on arbitrary voice/noise");
        // Parakeet wake-probe job was dispatched; non-wake text must be ignored cleanly.
        let job = jobs.try_recv().expect("barge wake probe job");
        assert!(job.wake);
        v.on_wake_text(job.take, "that sounds interesting wait a second".into());
        assert_eq!(v.phase, Phase::Speaking, "non-wake probe text must keep JARVIS speaking");
        // Bare "Jarvis" OR "Hey Jarvis" at start of probe interrupts cleanly!
        v.on_wake_text(v.take, "Jarvis".into());
        assert_eq!(v.phase, Phase::Speaking, "unsolicited transcript");
        t += 0.05;
        v.note_barge_frame(t, Some(0.92));
        v.level_reading_with_vad(0.85, t, Some(0.92));
        let next = jobs.try_recv().expect("second wake probe");
        v.on_wake_text(next.take, "Jarvis stop explain the second part".into());
        assert_eq!(v.phase, Phase::HandsFree, "saying bare Jarvis during TTS must interrupt into HandsFree");
        assert_eq!(v.best, "stop explain the second part");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn speaking_wake_requires_clean_sustained_speech_and_starts_one_take() {
        let (mut v, _jobs, wav) = voice();
        v.wake_hold = true;
        v.start_speaking(v.now());
        v.on_audio_chunk(0.9, &[0.5; 1024]);
        assert_eq!(v.barge_samples, 0);
        v.reverb_settle_until = 0.0;
        v.on_audio_chunk(0.9, &[0.5; 1024]);
        assert_eq!(v.barge_samples, 0, "no render reference");
        let t = v.now() + 1.0;
        let take = v.take;
        v.note_barge_frame(t, Some(0.95));
        assert!(!v.barge_wake_hit(t, 0.99));
        v.note_barge_frame(t, None);
        v.note_barge_frame(t, Some(0.95));
        assert!(!v.barge_wake_hit(t, 0.99));
        v.note_barge_frame(t, Some(0.95));
        assert!(!v.barge_wake_hit(t, 0.50));
        assert_eq!(v.phase, Phase::Speaking);
        let owner: Vec<f32> = (0..8192).map(|i| (i as f32 * 0.055).sin() * 0.25).collect();
        assert_eq!(v.voice_profile.enroll_sample(&owner, 1), Some((1, true)));
        assert!(!v.barge_wake_hit(t, 0.90), "unverifiable speaker");
        v.barge_samples = owner.len();
        *v.buf.lock().unwrap() = owner;
        assert!(v.barge_wake_hit(t, 0.90));
        assert!(!v.barge_wake_hit(t, 0.90), "duplicate wake");
        assert_eq!(v.phase, Phase::HandsFree);
        assert_eq!(v.take, take + 1);
        assert!(!v.wake_hold && !v.spoke && v.needs_voice);
        assert!(!v.aec_active.load(Ordering::Relaxed));
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn has_real_speech_rejects_silence_and_transient_clicks() {
        assert!(!has_real_speech(&vec![0.0f32; RATE as usize]));
        let mut click = vec![0.0f32; RATE as usize];
        for s in &mut click[100..250] {
            *s = 0.5;
        }
        assert!(!has_real_speech(&click), "short 10ms click must be rejected");
        let speech = vec![0.05f32; RATE as usize / 2];
        assert!(has_real_speech(&speech), "500ms voiced audio must pass");
    }

    #[test]
    fn reverb_settle_suppresses_post_tts_echo_after_speaking() {
        let (mut v, _jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        v.handle(Ev::Cmd(json!({ "cmd": "speaking", "on": true, "barge_in": true })));
        v.handle(Ev::Cmd(json!({ "cmd": "listen", "wait": 8.0 })));
        assert_eq!(v.phase, Phase::HandsFree);
        // Immediately after Speaking -> HandsFree, residual echo within 280ms settle must NOT set spoke=true
        let now = v.now();
        v.level_reading_with_vad(0.80, now + 0.05, Some(0.90));
        assert!(!v.spoke, "echo during 280ms post-TTS reverb settle must not mark spoke=true");
        // After settle expires, real speech counts normally
        v.level_reading_with_vad(0.80, now + REVERB_SETTLE + 0.05, Some(0.90));
        v.level_reading_with_vad(0.80, now + REVERB_SETTLE + 0.15, Some(0.90));
        v.level_reading_with_vad(0.80, now + REVERB_SETTLE + 0.25, Some(0.90));
        v.level_reading_with_vad(0.80, now + REVERB_SETTLE + 0.35, Some(0.90));
        assert!(v.spoke, "sustained speech after reverb settle must mark spoke=true");
        let _ = std::fs::remove_file(wav);
    }

    #[test]
    fn a_noisy_empty_read_cannot_block_the_next_wake_phrase() {
        let (mut v, jobs, wav) = voice();
        wake_cmd(&mut v, "wake", true);
        v.tick();
        let take = v.take;
        v.handle(Ev::Cmd(json!({ "cmd": "mic", "id": "" })));
        assert_eq!(v.phase, Phase::Wake, "restoring the same mic must not restart the stream");
        assert_eq!(v.take, take);
        let job = heard_something(&mut v, &jobs);
        v.on_wake_text(job.take, String::new());
        v.level_reading(0.52, 1.0);
        v.level_reading(0.91, 1.25);
        v.tick_wake(2.0);
        let next = jobs.try_recv().expect("a new voice gets a read without a prior quiet gap");
        v.on_wake_text(next.take, "Hey Roamies, what time is it".into());
        assert_eq!(v.phase, Phase::HandsFree);
        let _ = std::fs::remove_file(wav);
    }
}
