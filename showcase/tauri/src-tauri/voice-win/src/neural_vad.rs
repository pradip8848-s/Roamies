// Lightweight on-device Neural VAD (Silero VAD v5 ONNX, MIT, ~2 MB) and Neural Wake Word
// (openWakeWord ONNX: melspectrogram + speech embedding + hey_jarvis_v0.1, <25 MB RAM).
// Reuses Microsoft's already-bundled onnxruntime.dll via parakeet_rs::ort (zero extra DLLs or crates),
// enabling <50ms, <25MB "Hey Jarvis" wake word EVEN in Low-RAM Cloud STT mode when Parakeet is unloaded!

use crate::onnx;
use parakeet_rs::ort::{self, session::Session, value::Tensor};
use std::collections::VecDeque;
use std::path::Path;

const SILERO_CHUNK: usize = 512; // 32 ms @ 16 kHz
const SILERO_CTX: usize = 64;    // 4 ms context prefix required by Silero VAD v5
const SILERO_STATE_LEN: usize = 2 * 1 * 128;

const OWW_HOP: usize = 1280;     // 80 ms hop @ 16 kHz
const OWW_MEL_BINS: usize = 32;
const OWW_MEL_WIN: usize = 76;   // 76 mel frames -> 1 embedding (96-d)
const OWW_MEL_STEP: usize = 8;   // 8 mel frames per 80 ms hop
const OWW_EMB_DIM: usize = 96;
const OWW_EMB_WIN: usize = 16;   // 16 embeddings -> wake classifier

pub struct SileroVad {
    session: Session,
    state: Vec<f32>,
    ctx: [f32; SILERO_CTX],
    pending: VecDeque<f32>,
    last_prob: f32,
}

impl SileroVad {
    pub fn load(dir: &Path) -> Option<Self> {
        let model = dir.join("silero_vad.onnx");
        if !model.is_file() {
            return None;
        }
        let env = onnx::environment().ok()?;
        let session = Session::builder(&env)
            .ok()?
            .with_intra_threads(1)
            .ok()?
            .commit_from_file(&model)
            .ok()?;
        crate::log("Silero VAD v5 ONNX loaded (<25 MB low-RAM neural VAD active)");
        Some(Self {
            session,
            state: vec![0.0; SILERO_STATE_LEN],
            ctx: [0.0; SILERO_CTX],
            pending: VecDeque::with_capacity(SILERO_CHUNK * 4),
            last_prob: 0.0,
        })
    }

    pub fn reset(&mut self) {
        self.state.fill(0.0);
        self.ctx = [0.0; SILERO_CTX];
        self.pending.clear();
        self.last_prob = 0.0;
    }

    /// Feed 16 kHz mono samples; returns the max speech probability across any 32 ms frames scored.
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
            if let Ok(p) = self.score_frame(frame) {
                self.last_prob = p;
                max_p = Some(max_p.map_or(p, |m| m.max(p)));
            }
        }
        max_p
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

pub struct OpenWakeWord {
    mel: Session,
    emb: Session,
    wake: Session,
    audio_q: VecDeque<f32>,
    mel_buf: VecDeque<[f32; OWW_MEL_BINS]>,
    emb_buf: VecDeque<[f32; OWW_EMB_DIM]>,
    threshold: f32,
    hits: u8,
}

impl OpenWakeWord {
    pub fn load(dir: &Path, wake_file: &str) -> Option<Self> {
        let mel_p = dir.join("melspectrogram.onnx");
        let emb_p = dir.join("embedding_model.onnx");
        let wake_p = dir.join(wake_file);
        if !mel_p.is_file() || !emb_p.is_file() || !wake_p.is_file() {
            return None;
        }
        let env = onnx::environment().ok()?;
        let load_s = |p: &Path| {
            Session::builder(&env)
                .ok()?
                .with_intra_threads(1)
                .ok()?
                .commit_from_file(p)
                .ok()
        };
        let mel = load_s(&mel_p)?;
        let emb = load_s(&emb_p)?;
        let wake = load_s(&wake_p)?;
        crate::log(&format!("openWakeWord ONNX loaded ({wake_file}) — <25 MB instant wake active!"));
        Some(Self {
            mel,
            emb,
            wake,
            audio_q: VecDeque::with_capacity(OWW_HOP * 4),
            mel_buf: VecDeque::with_capacity(OWW_MEL_WIN + 32),
            emb_buf: VecDeque::with_capacity(OWW_EMB_WIN + 4),
            threshold: 0.55,
            hits: 0,
        })
    }

    pub fn set_threshold(&mut self, t: f32) {
        self.threshold = t.clamp(0.25, 0.90);
    }

    pub fn reset(&mut self) {
        self.audio_q.clear();
        self.mel_buf.clear();
        self.emb_buf.clear();
        self.hits = 0;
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
            if let Ok(score) = self.step_hop(pcm16) {
                if score >= self.threshold {
                    self.hits = self.hits.saturating_add(1);
                    if self.hits >= 1 {
                        triggered = Some(score);
                        self.reset();
                        break;
                    }
                } else {
                    self.hits = 0;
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
