// Lightweight on-device Neural VAD (Silero VAD v5 ONNX, MIT, ~2 MB) and Neural Wake Word
// (openWakeWord ONNX: melspectrogram + speech embedding + hey_jarvis_v0.1, <25 MB RAM).
// Reuses Microsoft's already-bundled onnxruntime.dll via parakeet_rs::ort (zero extra DLLs or crates),
// enabling <50ms, <25MB "Hey Jarvis" wake word EVEN in Low-RAM Cloud STT mode when Parakeet is unloaded!

use crate::onnx;
use parakeet_rs::ort::{self, session::Session, value::Tensor};
use std::collections::VecDeque;
use std::path::Path;
use std::time::Instant;

const SILERO_CHUNK: usize = 512; // 32 ms @ 16 kHz
const SILERO_CTX: usize = 64;    // 4 ms context prefix required by Silero VAD v5
const SILERO_STATE_LEN: usize = 2 * 1 * 128;

const OWW_HOP: usize = 1280;     // 80 ms hop @ 16 kHz
const OWW_MEL_BINS: usize = 32;
const OWW_MEL_WIN: usize = 76;   // 76 mel frames -> 1 embedding (96-d)
const OWW_MEL_STEP: usize = 8;   // 8 mel frames per 80 ms hop
const OWW_EMB_DIM: usize = 96;
const OWW_EMB_WIN: usize = 16;   // 16 embeddings -> wake classifier
const OWW_REQUIRED_HITS: u8 = 2; // 2 consecutive 80 ms frames (160 ms) to reject TV/music spikes
const OWW_REFRACTORY_SECS: f64 = 1.2;

pub struct SileroVad {
    session: Session,
    state: Vec<f32>,
    ctx: [f32; SILERO_CTX],
    pending: VecDeque<f32>,
    last_prob: f32,
    err_logged: bool,
}

impl SileroVad {
    pub fn load(dir: &Path) -> Option<Self> {
        let model = dir.join("silero_vad.onnx");
        if !model.is_file() {
            crate::log(&format!(
                "Silero VAD unavailable: missing {} (install Neural Wake Pack in Control Center -> Listening)",
                model.display()
            ));
            return None;
        }
        let env = match onnx::environment() {
            Ok(e) => e,
            Err(e) => {
                crate::log(&format!("Silero VAD ORT init failed: {e}"));
                return None;
            }
        };
        let session = match Session::builder(&env)
            .map_err(|e| e.to_string())
            .and_then(|b| b.with_intra_threads(1).map_err(|e| e.to_string()))
            .and_then(|b| b.with_inter_threads(1).map_err(|e| e.to_string()))
            .and_then(|b| b.with_parallel_execution(false).map_err(|e| e.to_string()))
            .and_then(|b| b.with_intra_op_spinning(false).map_err(|e| e.to_string()))
            .and_then(|b| b.with_inter_op_spinning(false).map_err(|e| e.to_string()))
            .and_then(|mut b| b.commit_from_file(&model).map_err(|e| e.to_string()))
        {
            Ok(s) => s,
            Err(e) => {
                crate::log(&format!("Silero VAD failed to load {}: {e}", model.display()));
                return None;
            }
        };
        let mut vad = Self {
            session,
            state: vec![0.0; SILERO_STATE_LEN],
            ctx: [0.0; SILERO_CTX],
            pending: VecDeque::with_capacity(SILERO_CHUNK * 4),
            last_prob: 0.0,
            err_logged: false,
        };
        // Validate v5 tensor contract (input/state/sr -> output/stateN) immediately at load time
        // so an incompatible v4 model never fails silently on every audio frame.
        if let Err(e) = vad.score_frame(vec![0.0; SILERO_CTX + SILERO_CHUNK]) {
            crate::log(&format!(
                "Silero VAD v5 tensor validation failed (expected input/state/sr -> output/stateN): {e} — falling back to adaptive RMS VAD"
            ));
            return None;
        }
        vad.reset();
        crate::log("Silero VAD v5 ONNX loaded & verified (<25 MB low-RAM neural VAD active)");
        Some(vad)
    }

    pub fn reset(&mut self) {
        self.state.fill(0.0);
        self.ctx = [0.0; SILERO_CTX];
        self.pending.clear();
        self.last_prob = 0.0;
    }

    /// Feed 16 kHz mono samples; returns the max speech probability across any 32 ms frames scored,
    /// or the most recent scored probability on intermediate sub-512-sample chunks so callers never
    /// fall back to noisy RMS gating on 3 out of 4 128-sample AEC chunks.
    pub fn process(&mut self, samples: &[f32]) -> Option<f32> {
        self.pending.extend(samples.iter().copied());
        let mut max_p: Option<f32> = None;
        while self.pending.len() >= SILERO_CHUNK {
            let mut frame = Vec::with_capacity(SILERO_CTX + SILERO_CHUNK);
            frame.extend_from_slice(&self.ctx);
            for _ in 0..SILERO_CHUNK {
                frame.push(self.pending.pop_front().unwrap_or(0.0));
            }
            self.ctx.copy_from_slice(&frame[SILERO_CHUNK..SILERO_CHUNK + SILERO_CTX]);
            match self.score_frame(frame) {
                Ok(p) => {
                    self.last_prob = p;
                    max_p = Some(max_p.map_or(p, |m| m.max(p)));
                }
                Err(e) => {
                    if !self.err_logged {
                        self.err_logged = true;
                        crate::log(&format!("Silero VAD runtime error (falling back to RMS gate): {e}"));
                    }
                    return None;
                }
            }
        }
        max_p.or(if self.err_logged { None } else { Some(self.last_prob) })
    }

    fn score_frame(&mut self, frame: Vec<f32>) -> Result<f32, String> {
        let input = Tensor::from_array(([1usize, SILERO_CTX + SILERO_CHUNK], frame)).map_err(|e| e.to_string())?;
        let state = Tensor::from_array(([2usize, 1, 128], self.state.clone())).map_err(|e| e.to_string())?;
        let sr = Tensor::from_array(([1usize], vec![16_000i64])).map_err(|e| e.to_string())?;
        let outputs = self
            .session
            .run(ort::inputs!["input" => input, "state" => state, "sr" => sr])
            .map_err(|e| e.to_string())?;
        let (_, prob) = outputs["output"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (_, next_state) = outputs["stateN"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        if next_state.len() == SILERO_STATE_LEN {
            self.state.copy_from_slice(next_state);
        }
        Ok(prob.first().copied().unwrap_or(0.0).clamp(0.0, 1.0))
    }
}

/// Pure debounce + refractory gate for neural wake-word scores:
/// requires `required_hits` consecutive frames >= threshold AND enforces a 1.2s refractory window after each trigger.
pub struct WakeDebounce {
    threshold: f32,
    required_hits: u8,
    refractory_secs: f64,
    hits: u8,
    refractory_until: Option<f64>,
}

impl WakeDebounce {
    pub fn new(threshold: f32, required_hits: u8, refractory_secs: f64) -> Self {
        Self {
            threshold: threshold.clamp(0.25, 0.90),
            required_hits: required_hits.max(1),
            refractory_secs: refractory_secs.max(0.0),
            hits: 0,
            refractory_until: None,
        }
    }

    pub fn set_threshold(&mut self, t: f32) {
        self.threshold = t.clamp(0.25, 0.90);
    }

    pub fn reset(&mut self) {
        self.hits = 0;
    }

    pub fn feed(&mut self, score: f32, now_secs: f64) -> Option<f32> {
        if self.refractory_until.is_some_and(|until| now_secs < until) {
            self.hits = 0;
            return None;
        }
        if score >= self.threshold {
            self.hits = self.hits.saturating_add(1);
            if self.hits >= self.required_hits {
                self.hits = 0;
                self.refractory_until = Some(now_secs + self.refractory_secs);
                return Some(score);
            }
        } else {
            self.hits = 0;
        }
        None
    }
}

pub struct OpenWakeWord {
    mel: Session,
    emb: Session,
    wake: Session,
    audio_q: VecDeque<f32>,
    mel_buf: VecDeque<[f32; OWW_MEL_BINS]>,
    emb_buf: VecDeque<[f32; OWW_EMB_DIM]>,
    debounce: WakeDebounce,
    t0: Instant,
    err_logged: bool,
}

impl OpenWakeWord {
    pub fn load(dir: &Path, wake_file: &str) -> Option<Self> {
        let mel_p = dir.join("melspectrogram.onnx");
        let emb_p = dir.join("embedding_model.onnx");
        let wake_p = dir.join(wake_file);
        let mut missing = Vec::new();
        if !mel_p.is_file() {
            missing.push("melspectrogram.onnx");
        }
        if !emb_p.is_file() {
            missing.push("embedding_model.onnx");
        }
        if !wake_p.is_file() {
            missing.push(wake_file);
        }
        if !missing.is_empty() {
            crate::log(&format!(
                "openWakeWord unavailable: missing [{}] in {} (install Neural Wake Pack in Control Center -> Listening)",
                missing.join(", "),
                dir.display()
            ));
            return None;
        }
        let env = match onnx::environment() {
            Ok(e) => e,
            Err(e) => {
                crate::log(&format!("openWakeWord ORT init failed: {e}"));
                return None;
            }
        };
        let load_s = |p: &Path, label: &str| {
            match Session::builder(&env)
                .map_err(|e| e.to_string())
                .and_then(|b| b.with_intra_threads(1).map_err(|e| e.to_string()))
                .and_then(|b| b.with_inter_threads(1).map_err(|e| e.to_string()))
                .and_then(|b| b.with_parallel_execution(false).map_err(|e| e.to_string()))
                .and_then(|b| b.with_intra_op_spinning(false).map_err(|e| e.to_string()))
                .and_then(|b| b.with_inter_op_spinning(false).map_err(|e| e.to_string()))
                .and_then(|mut b| b.commit_from_file(p).map_err(|e| e.to_string()))
            {
                Ok(s) => Some(s),
                Err(e) => {
                    crate::log(&format!("openWakeWord failed to load {label} ({}): {e}", p.display()));
                    None
                }
            }
        };
        let mel = load_s(&mel_p, "melspectrogram.onnx")?;
        let emb = load_s(&emb_p, "embedding_model.onnx")?;
        let wake = load_s(&wake_p, wake_file)?;
        crate::log(&format!(
            "openWakeWord ONNX loaded ({wake_file}) — <25 MB instant wake active (2-frame debounce + {:.1}s refractory)!",
            OWW_REFRACTORY_SECS
        ));
        Some(Self {
            mel,
            emb,
            wake,
            audio_q: VecDeque::with_capacity(OWW_HOP * 4),
            mel_buf: VecDeque::with_capacity(OWW_MEL_WIN + 32),
            emb_buf: VecDeque::with_capacity(OWW_EMB_WIN + 4),
            debounce: WakeDebounce::new(0.55, OWW_REQUIRED_HITS, OWW_REFRACTORY_SECS),
            t0: Instant::now(),
            err_logged: false,
        })
    }

    pub fn set_threshold(&mut self, t: f32) {
        self.debounce.set_threshold(t);
    }

    pub fn reset(&mut self) {
        self.audio_q.clear();
        self.mel_buf.clear();
        self.emb_buf.clear();
        self.debounce.reset();
    }

    /// Feed 16 kHz mono float samples (-1..1). Returns Some(score) when wake phrase triggers!
    pub fn process(&mut self, samples: &[f32]) -> Option<f32> {
        self.audio_q.extend(samples.iter().copied());
        let mut triggered: Option<f32> = None;
        while self.audio_q.len() >= OWW_HOP {
            let mut pcm16 = Vec::with_capacity(OWW_HOP);
            for _ in 0..OWW_HOP {
                // openWakeWord melspectrogram.onnx expects int16-range float32 values (-32768..32767)
                pcm16.push((self.audio_q.pop_front().unwrap_or(0.0).clamp(-1.0, 1.0)) * 32767.0);
            }
            let now_secs = self.t0.elapsed().as_secs_f64();
            match self.step_hop(pcm16) {
                Ok(score) => {
                    if let Some(hit) = self.debounce.feed(score, now_secs) {
                        triggered = Some(hit);
                        self.reset();
                        break;
                    }
                }
                Err(e) => {
                    if !self.err_logged {
                        self.err_logged = true;
                        crate::log(&format!("openWakeWord runtime error: {e}"));
                    }
                }
            }
        }
        triggered
    }

    fn step_hop(&mut self, pcm16: Vec<f32>) -> Result<f32, String> {
        // 1. Melspectrogram
        let mel_in = Tensor::from_array(([1usize, OWW_HOP], pcm16)).map_err(|e| e.to_string())?;
        let mel_out = self.mel.run(ort::inputs![mel_in]).map_err(|e| e.to_string())?;
        let (_, mel_data) = mel_out[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        for frame in mel_data.chunks_exact(OWW_MEL_BINS) {
            let mut row = [0.0f32; OWW_MEL_BINS];
            for (i, &v) in frame.iter().enumerate() {
                row[i] = v / 10.0 + 2.0;
            }
            self.mel_buf.push_back(row);
        }
        while self.mel_buf.len() > OWW_MEL_WIN + 64 {
            self.mel_buf.pop_front();
        }
        if self.mel_buf.len() < OWW_MEL_WIN {
            return Ok(0.0);
        }

        // 2. Speech embedding on latest 76x32 mel window
        let start = self.mel_buf.len() - OWW_MEL_WIN;
        let mut flat_mel = Vec::with_capacity(OWW_MEL_WIN * OWW_MEL_BINS);
        for i in start..self.mel_buf.len() {
            flat_mel.extend_from_slice(&self.mel_buf[i]);
        }
        // Advance mel buffer to avoid redundant overlap beyond step
        if self.mel_buf.len() >= OWW_MEL_WIN + OWW_MEL_STEP {
            for _ in 0..OWW_MEL_STEP {
                self.mel_buf.pop_front();
            }
        }
        let emb_in = Tensor::from_array(([1usize, OWW_MEL_WIN, OWW_MEL_BINS, 1], flat_mel)).map_err(|e| e.to_string())?;
        let emb_out = self.emb.run(ort::inputs![emb_in]).map_err(|e| e.to_string())?;
        let (_, emb_data) = emb_out[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        if emb_data.len() < OWW_EMB_DIM {
            return Ok(0.0);
        }
        let mut emb_row = [0.0f32; OWW_EMB_DIM];
        emb_row.copy_from_slice(&emb_data[..OWW_EMB_DIM]);
        self.emb_buf.push_back(emb_row);
        while self.emb_buf.len() > OWW_EMB_WIN {
            self.emb_buf.pop_front();
        }
        if self.emb_buf.len() < OWW_EMB_WIN {
            return Ok(0.0);
        }

        // 3. Wake word classifier on [1, 16, 96]
        let mut flat_emb = Vec::with_capacity(OWW_EMB_WIN * OWW_EMB_DIM);
        for row in &self.emb_buf {
            flat_emb.extend_from_slice(row);
        }
        let w_in = Tensor::from_array(([1usize, OWW_EMB_WIN, OWW_EMB_DIM], flat_emb)).map_err(|e| e.to_string())?;
        let w_out = self.wake.run(ort::inputs![w_in]).map_err(|e| e.to_string())?;
        let (_, score) = w_out[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        Ok(score.first().copied().unwrap_or(0.0).clamp(0.0, 1.0))
    }
}

/// Lightweight 1st-order 85 Hz high-pass filter (@ 16 kHz) that removes laptop fan hum,
/// AC rumble, and desk vibrations before VAD / wake-word / speaker scoring.
pub struct HighPass85 {
    prev_x: f32,
    prev_y: f32,
}

impl Default for HighPass85 {
    fn default() -> Self {
        Self::new()
    }
}

impl HighPass85 {
    // alpha = RC / (RC + dt) for fc = 85 Hz @ 16 kHz -> ~0.9677
    const ALPHA: f32 = 0.9677;

    pub fn new() -> Self {
        Self { prev_x: 0.0, prev_y: 0.0 }
    }

    pub fn reset(&mut self) {
        self.prev_x = 0.0;
        self.prev_y = 0.0;
    }

    pub fn filter_into(&mut self, input: &[f32], out: &mut Vec<f32>) {
        out.clear();
        out.reserve(input.len());
        let mut px = self.prev_x;
        let mut py = self.prev_y;
        for &x in input {
            let y = Self::ALPHA * (py + x - px);
            px = x;
            py = y;
            out.push(y);
        }
        self.prev_x = px;
        self.prev_y = py;
    }
}

/// Pure-Rust zero-dependency Personal Speaker Voiceprint Profile.
/// Captures a 13-D L2-normalized spectral-envelope + ZCR fingerprint from 3 enrolled
/// "Hey JARVIS" utterances so background TV/other voices are rejected while the owner passes cleanly.
const VP_BANDS: [f32; 12] = [
    120.0, 180.0, 260.0, 380.0, 540.0, 760.0, 1050.0, 1450.0, 1950.0, 2550.0, 3200.0, 3900.0,
];
const VP_DIM: usize = 13;

pub struct VoiceProfile {
    centroid: Option<[f32; VP_DIM]>,
    samples_enrolled: usize,
    strictness: f32,
    pending_vecs: Vec<[f32; VP_DIM]>,
}

impl Default for VoiceProfile {
    fn default() -> Self {
        Self::new()
    }
}

impl VoiceProfile {
    pub fn new() -> Self {
        Self {
            centroid: None,
            samples_enrolled: 0,
            strictness: 0.74,
            pending_vecs: Vec::new(),
        }
    }

    pub fn is_enrolled(&self) -> bool {
        self.centroid.is_some()
    }

    pub fn samples(&self) -> usize {
        self.samples_enrolled
    }

    pub fn strictness(&self) -> f32 {
        self.strictness
    }

    pub fn set_strictness(&mut self, s: f32) {
        self.strictness = s.clamp(0.60, 0.88);
    }

    pub fn start_enrollment(&mut self) {
        self.pending_vecs.clear();
    }

    pub fn clear(&mut self, path: Option<&Path>) {
        self.centroid = None;
        self.samples_enrolled = 0;
        self.pending_vecs.clear();
        if let Some(p) = path {
            let _ = std::fs::remove_file(p);
        }
    }

    pub fn load_file(path: &Path) -> Self {
        let mut vp = Self::new();
        let Ok(raw) = std::fs::read_to_string(path) else {
            return vp;
        };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return vp;
        };
        if let Some(arr) = v.get("centroid").and_then(|x| x.as_array()) {
            if arr.len() == VP_DIM {
                let mut c = [0.0f32; VP_DIM];
                let mut ok = true;
                for (i, item) in arr.iter().enumerate() {
                    if let Some(f) = item.as_f64() {
                        c[i] = f as f32;
                    } else {
                        ok = false;
                        break;
                    }
                }
                if ok && Self::norm(&c) > 0.5 {
                    vp.centroid = Some(c);
                    vp.samples_enrolled = v.get("samples").and_then(|x| x.as_u64()).unwrap_or(3) as usize;
                    if let Some(s) = v.get("strictness").and_then(|x| x.as_f64()) {
                        vp.set_strictness(s as f32);
                    }
                }
            }
        }
        vp
    }

    pub fn save_file(&self, path: &Path) -> Result<(), String> {
        let Some(c) = self.centroid else {
            return Ok(());
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let body = serde_json::json!({
            "version": 1,
            "samples": self.samples_enrolled,
            "strictness": self.strictness,
            "centroid": c.to_vec(),
        });
        std::fs::write(path, body.to_string()).map_err(|e| e.to_string())
    }

    /// Extract a 13-D L2-normalized voiceprint from 16 kHz mono audio using Goertzel formant bands + ZCR.
    pub fn extract(samples: &[f32]) -> Option<[f32; VP_DIM]> {
        const FRAME: usize = 512; // 32 ms @ 16 kHz
        if samples.len() < FRAME * 3 {
            return None;
        }
        let mut acc = [0.0f32; VP_DIM];
        let mut voiced_frames = 0usize;
        let two_pi = std::f32::consts::TAU;
        let mut coeffs = [0.0f32; 12];
        for (i, &freq) in VP_BANDS.iter().enumerate() {
            let k = (freq * FRAME as f32) / 16_000.0;
            coeffs[i] = 2.0 * (two_pi * k / FRAME as f32).cos();
        }
        for frame in samples.chunks_exact(FRAME) {
            let rms = (frame.iter().map(|s| s * s).sum::<f32>() / FRAME as f32).sqrt();
            if rms < 0.008 {
                continue;
            }
            voiced_frames += 1;
            let inv_rms = 1.0 / rms.max(1e-5);
            let mut zcr = 0usize;
            for i in 1..FRAME {
                if (frame[i - 1] >= 0.0) != (frame[i] >= 0.0) {
                    zcr += 1;
                }
            }
            for (b, &coeff) in coeffs.iter().enumerate() {
                let mut s1 = 0.0f32;
                let mut s2 = 0.0f32;
                for &raw in frame {
                    let x = raw * inv_rms;
                    let s0 = x + coeff * s1 - s2;
                    s2 = s1;
                    s1 = s0;
                }
                let power = (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(1e-6);
                acc[b] += power.ln();
            }
            acc[12] += (zcr as f32 / FRAME as f32) * 8.0;
        }
        if voiced_frames < 3 {
            return None;
        }
        let inv = 1.0 / voiced_frames as f32;
        for v in &mut acc {
            *v *= inv;
        }
        // Center the 12 spectral log-band energies to remove overall mic gain variance
        let mean_band = acc[..12].iter().sum::<f32>() / 12.0;
        for v in &mut acc[..12] {
            *v -= mean_band;
        }
        let n = Self::norm(&acc);
        if n < 1e-4 {
            return None;
        }
        for v in &mut acc {
            *v /= n;
        }
        Some(acc)
    }

    fn norm(v: &[f32; VP_DIM]) -> f32 {
        v.iter().map(|x| x * x).sum::<f32>().sqrt()
    }

    pub fn enroll_sample(&mut self, samples: &[f32], target: usize) -> Option<(usize, bool)> {
        let vec = Self::extract(samples)?;
        self.pending_vecs.push(vec);
        let count = self.pending_vecs.len();
        if count >= target.max(1) {
            let mut avg = [0.0f32; VP_DIM];
            for v in &self.pending_vecs {
                for i in 0..VP_DIM {
                    avg[i] += v[i];
                }
            }
            let n = Self::norm(&avg).max(1e-5);
            for x in &mut avg {
                *x /= n;
            }
            self.centroid = Some(avg);
            self.samples_enrolled = count;
            self.pending_vecs.clear();
            return Some((count, true));
        }
        Some((count, false))
    }

    pub fn similarity(&self, samples: &[f32]) -> Option<f32> {
        let c = self.centroid?;
        let v = Self::extract(samples)?;
        let dot: f32 = c.iter().zip(v.iter()).map(|(a, b)| a * b).sum();
        Some(dot.clamp(-1.0, 1.0))
    }

    pub fn matches(&self, samples: &[f32]) -> (bool, Option<f32>) {
        if !self.is_enrolled() {
            return (true, None);
        }
        match self.similarity(samples) {
            Some(sim) => (sim >= self.strictness, Some(sim)),
            None => (true, None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wake_debounce_requires_two_consecutive_frames_and_enforces_refractory() {
        let mut d = WakeDebounce::new(0.55, 2, 1.2);
        // Single 80 ms spike (TV/music) must NOT trigger wake
        assert_eq!(d.feed(0.82, 0.08), None);
        assert_eq!(d.feed(0.10, 0.16), None);
        assert_eq!(d.feed(0.75, 0.24), None);
        // Second consecutive over-threshold frame triggers cleanly
        assert_eq!(d.feed(0.78, 0.32), Some(0.78));
        // Refractory window (1.2 s -> until 1.52 s) suppresses immediate re-triggers
        assert_eq!(d.feed(0.95, 0.50), None);
        assert_eq!(d.feed(0.95, 0.58), None);
        assert_eq!(d.feed(0.95, 1.40), None);
        // Once refractory expires (>= 1.52 s), 2 consecutive frames trigger again
        assert_eq!(d.feed(0.65, 1.60), None);
        assert_eq!(d.feed(0.68, 1.68), Some(0.68));
    }

    #[test]
    fn high_pass_85_attenuates_low_hum_and_preserves_speech() {
        let mut hp = HighPass85::new();
        let n = 4096;
        let hum: Vec<f32> = (0..n).map(|i| (std::f32::consts::TAU * 35.0 * i as f32 / 16_000.0).sin() * 0.5).collect();
        let voice: Vec<f32> = (0..n).map(|i| (std::f32::consts::TAU * 480.0 * i as f32 / 16_000.0).sin() * 0.5).collect();
        let mut out_hum = Vec::new();
        hp.filter_into(&hum, &mut out_hum);
        hp.reset();
        let mut out_voice = Vec::new();
        hp.filter_into(&voice, &mut out_voice);
        let rms = |s: &[f32]| (s[1024..].iter().map(|x| x * x).sum::<f32>() / (s.len() - 1024) as f32).sqrt();
        assert!(rms(&out_hum) < rms(&hum) * 0.55, "35 Hz fan/AC rumble must be attenuated");
        assert!(rms(&out_voice) > rms(&voice) * 0.90, "480 Hz voice fundamental must pass cleanly");
    }

    #[test]
    fn voice_profile_accepts_owner_and_rejects_other_speaker_spectrum() {
        let synth = |f1: f32, f2: f32, f3: f32| -> Vec<f32> {
            (0..8192)
                .map(|i| {
                    let t = i as f32 / 16_000.0;
                    0.22 * (std::f32::consts::TAU * f1 * t).sin()
                        + 0.16 * (std::f32::consts::TAU * f2 * t).sin()
                        + 0.08 * (std::f32::consts::TAU * f3 * t).sin()
                })
                .collect()
        };
        let owner1 = synth(140.0, 520.0, 1450.0);
        let owner2 = synth(145.0, 535.0, 1480.0);
        let owner3 = synth(138.0, 510.0, 1430.0);
        let tv_other = synth(360.0, 1950.0, 3250.0);

        let mut vp = VoiceProfile::new();
        assert!(vp.matches(&tv_other).0, "un-enrolled profile passes cleanly");
        assert_eq!(vp.enroll_sample(&owner1, 3), Some((1, false)));
        assert_eq!(vp.enroll_sample(&owner2, 3), Some((2, false)));
        assert_eq!(vp.enroll_sample(&owner3, 3), Some((3, true)));
        assert!(vp.is_enrolled());

        let (ok_owner, sim_owner) = vp.matches(&synth(142.0, 525.0, 1460.0));
        let (ok_other, sim_other) = vp.matches(&tv_other);
        assert!(ok_owner && sim_owner.unwrap() > 0.90, "owner voice must pass strongly: {sim_owner:?}");
        assert!(!ok_other && sim_other.unwrap() < 0.70, "different speaker/TV must be rejected: {sim_other:?}");
    }

    #[test]
    fn missing_model_dir_returns_none_without_panicking() {
        let dir = Path::new("/nonexistent/jarvis-vad-wake-test");
        assert!(SileroVad::load(dir).is_none());
        assert!(OpenWakeWord::load(dir, "hey_jarvis_v0.1.onnx").is_none());
    }
}
