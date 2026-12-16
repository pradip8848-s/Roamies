// Pure-Rust real-time audio pre-processing & acoustic echo cancellation (zero extra Cargo deps).
// Provides:
// 1. 1st-order 80 Hz High-Pass / DC Blocker (removes 50/60 Hz hum, desk thumps, and DC bias).
// 2. 256-point Radix-2 Cooley-Tukey FFT + 8-partition Frequency-Domain NLMS Adaptive Filter (PBFDAF,
//    64 ms echo tail @ 16 kHz, 8 ms hop) with Geigel / power-ratio Double-Talk Detector and gentle
//    residual echo suppression so hands-free speaker barge-in works cleanly even without headphones.

use std::collections::VecDeque;
use std::f32::consts::PI;

const BLOCK: usize = 128; // 8 ms hop @ 16 kHz
const FFT_N: usize = 256; // 50% overlap-save
const BINS: usize = FFT_N / 2 + 1;
const PARTITIONS: usize = 16; // 16 * 8 ms = 128 ms linear echo tail for room acoustics

#[derive(Clone, Copy, Default)]
struct C32 {
    re: f32,
    im: f32,
}

impl C32 {
    #[inline]
    fn new(re: f32, im: f32) -> Self {
        Self { re, im }
    }
    #[inline]
    fn add(self, o: Self) -> Self {
        Self::new(self.re + o.re, self.im + o.im)
    }
    #[inline]
    fn sub(self, o: Self) -> Self {
        Self::new(self.re - o.re, self.im - o.im)
    }
    #[inline]
    fn mul(self, o: Self) -> Self {
        Self::new(self.re * o.re - self.im * o.im, self.re * o.im + self.im * o.re)
    }
    #[inline]
    fn conj(self) -> Self {
        Self::new(self.re, -self.im)
    }
    #[inline]
    fn norm2(self) -> f32 {
        self.re * self.re + self.im * self.im
    }
}

fn fft_inplace(buf: &mut [C32; FFT_N], inverse: bool) {
    // Bit-reversal permutation
    let mut j = 0usize;
    for i in 1..FFT_N {
        let mut bit = FFT_N >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            buf.swap(i, j);
        }
    }
    // Iterative Cooley-Tukey butterflies
    let sign = if inverse { 1.0f32 } else { -1.0f32 };
    let mut len = 2usize;
    while len <= FFT_N {
        let ang = sign * 2.0 * PI / (len as f32);
        let wlen = C32::new(ang.cos(), ang.sin());
        let half = len >> 1;
        let mut i = 0;
        while i < FFT_N {
            let mut w = C32::new(1.0, 0.0);
            for k in 0..half {
                let u = buf[i + k];
                let v = buf[i + k + half].mul(w);
                buf[i + k] = u.add(v);
                buf[i + k + half] = u.sub(v);
                w = w.mul(wlen);
            }
            i += len;
        }
        len <<= 1;
    }
    if inverse {
        let inv = 1.0 / (FFT_N as f32);
        for c in buf.iter_mut() {
            c.re *= inv;
            c.im *= inv;
        }
    }
}

/// 1st-order high-pass filter (~80 Hz cutoff) that strips DC offset and low-frequency rumble.
pub struct HighPass80 {
    alpha: f32,
    prev_x: f32,
    prev_y: f32,
}

impl HighPass80 {
    pub fn new(sample_rate: u32) -> Self {
        let sr = (sample_rate.max(8_000)) as f32;
        let rc = 1.0 / (2.0 * PI * 80.0);
        let dt = 1.0 / sr;
        let alpha = rc / (rc + dt);
        Self { alpha, prev_x: 0.0, prev_y: 0.0 }
    }

    #[inline]
    pub fn process_sample(&mut self, x: f32) -> f32 {
        let y = self.alpha * (self.prev_y + x - self.prev_x);
        self.prev_x = x;
        self.prev_y = y;
        y
    }

    pub fn process_slice(&mut self, samples: &mut [f32]) {
        for s in samples.iter_mut() {
            *s = self.process_sample(*s);
        }
    }
}

/// Partitioned-block frequency-domain NLMS acoustic echo canceller operating at 16 kHz mono.
pub struct EchoCanceller {
    /// Rolling speaker reference frames in frequency domain (PARTITIONS x BINS).
    x_hist: [[C32; BINS]; PARTITIONS],
    /// Adaptive filter weights per partition (PARTITIONS x BINS).
    weights: [[C32; BINS]; PARTITIONS],
    /// Smoothed per-bin render power spectrum for step-size normalization.
    power: [f32; BINS],
    /// Previous 128 samples of far-end reference (for overlap-save 256-sample FFT).
    ref_prev: [f32; BLOCK],
    /// Queued samples waiting for a full 128-sample block.
    mic_q: VecDeque<f32>,
    ref_q: VecDeque<f32>,
    /// Smoothed near-end / render RMS for double-talk detection.
    ref_rms_smooth: f32,
    err_rms_smooth: f32,
    /// True when the last processed block contained significant far-end loudspeaker energy.
    pub render_active: bool,
}

impl Default for EchoCanceller {
    fn default() -> Self {
        Self::new()
    }
}

impl EchoCanceller {
    pub fn new() -> Self {
        Self {
            x_hist: [[C32::default(); BINS]; PARTITIONS],
            weights: [[C32::default(); BINS]; PARTITIONS],
            power: [1e-4; BINS],
            ref_prev: [0.0; BLOCK],
            mic_q: VecDeque::with_capacity(BLOCK * 4),
            ref_q: VecDeque::with_capacity(BLOCK * 8),
            ref_rms_smooth: 0.0,
            err_rms_smooth: 0.0,
            render_active: false,
        }
    }

    pub fn reset(&mut self) {
        self.x_hist = [[C32::default(); BINS]; PARTITIONS];
        self.weights = [[C32::default(); BINS]; PARTITIONS];
        self.power = [1e-4; BINS];
        self.ref_prev = [0.0; BLOCK];
        self.mic_q.clear();
        self.ref_q.clear();
        self.ref_rms_smooth = 0.0;
        self.err_rms_smooth = 0.0;
        self.render_active = false;
    }

    /// Push 16 kHz mono speaker loopback samples.
    pub fn push_render(&mut self, samples: &[f32]) {
        // Cap lag to ~120 ms so Bluetooth/WASAPI drift cannot accumulate unbounded delay.
        const MAX_REF: usize = 16_000 * 120 / 1000;
        for &s in samples {
            if self.ref_q.len() >= MAX_REF {
                self.ref_q.pop_front();
            }
            self.ref_q.push_back(s);
        }
    }

    /// Process 16 kHz mono mic samples against queued speaker loopback, returning cleaned 16 kHz audio.
    /// If speaker loopback is completely silent/absent, passes mic through unchanged with zero latency.
    pub fn process_mic(&mut self, mic: &[f32], out: &mut Vec<f32>) {
        out.clear();
        if self.ref_q.is_empty() && self.mic_q.is_empty() && !self.render_active {
            out.extend_from_slice(mic);
            return;
        }
        self.mic_q.extend(mic.iter().copied());
        while self.mic_q.len() >= BLOCK {
            let mut m_blk = [0.0f32; BLOCK];
            let mut r_blk = [0.0f32; BLOCK];
            for i in 0..BLOCK {
                m_blk[i] = self.mic_q.pop_front().unwrap_or(0.0);
                r_blk[i] = self.ref_q.pop_front().unwrap_or(0.0);
            }
            let cleaned = self.process_block(&m_blk, &r_blk);
            out.extend_from_slice(&cleaned);
        }
    }

    fn process_block(&mut self, mic: &[f32; BLOCK], render: &[f32; BLOCK]) -> [f32; BLOCK] {
        let ref_rms = (render.iter().map(|s| s * s).sum::<f32>() / BLOCK as f32).sqrt();
        let mic_rms = (mic.iter().map(|s| s * s).sum::<f32>() / BLOCK as f32).sqrt();
        self.ref_rms_smooth = self.ref_rms_smooth * 0.85 + ref_rms * 0.15;
        self.render_active = self.ref_rms_smooth > 0.002;

        // Build 256-sample overlap-save render block [ref_prev | render]
        let mut x_fft = [C32::default(); FFT_N];
        for i in 0..BLOCK {
            x_fft[i] = C32::new(self.ref_prev[i], 0.0);
            x_fft[BLOCK + i] = C32::new(render[i], 0.0);
        }
        self.ref_prev.copy_from_slice(render);
        fft_inplace(&mut x_fft, false);

        // Shift partition history and insert newest render spectrum
        for p in (1..PARTITIONS).rev() {
            self.x_hist[p] = self.x_hist[p - 1];
        }
        self.x_hist[0].copy_from_slice(&x_fft[..BINS]);

        // Predict echo spectrum Y(k) = sum_p W_p(k) * X_p(k)
        let mut y_fft = [C32::default(); FFT_N];
        for k in 0..BINS {
            let mut acc = C32::default();
            for p in 0..PARTITIONS {
                acc = acc.add(self.weights[p][k].mul(self.x_hist[p][k]));
            }
            y_fft[k] = acc;
            if k > 0 && k < FFT_N / 2 {
                y_fft[FFT_N - k] = acc.conj();
            }
        }
        fft_inplace(&mut y_fft, true);

        // Overlap-save error: e = mic - y_hat[BLOCK..FFT_N]
        let mut err = [0.0f32; BLOCK];
        let mut err_energy = 0.0f32;
        let mut y_energy = 0.0f32;
        for i in 0..BLOCK {
            let y_hat = y_fft[BLOCK + i].re;
            let e = mic[i] - y_hat;
            err[i] = e;
            err_energy += e * e;
            y_energy += y_hat * y_hat;
        }
        let err_rms = (err_energy / BLOCK as f32).sqrt();
        let y_rms = (y_energy / BLOCK as f32).sqrt();
        self.err_rms_smooth = self.err_rms_smooth * 0.8 + err_rms * 0.2;

        // Scale-invariant double-talk detector:
        // Only freeze weights via predicted-echo comparison once the filter has actually converged
        // (smoothed residual err_rms_smooth < 0.7 * y_rms) so initial adaptation is never stalled mid-way!
        let filter_converged = y_rms > 0.004 && self.err_rms_smooth < y_rms * 0.70;
        let double_talk = if filter_converged {
            err_rms > y_rms * 0.85 + 0.012
        } else {
            mic_rms > self.ref_rms_smooth * 2.2 + 0.025
        };
        if ref_rms > 0.0015 && !double_talk {
            let mut e_fft = [C32::default(); FFT_N];
            for i in 0..BLOCK {
                e_fft[BLOCK + i] = C32::new(err[i], 0.0);
            }
            fft_inplace(&mut e_fft, false);

            let mu = 0.35f32 / (PARTITIONS as f32);
            for k in 0..BINS {
                let mut total_p = 1e-4f32;
                for p in 0..PARTITIONS {
                    total_p += self.x_hist[p][k].norm2();
                }
                self.power[k] = self.power[k] * 0.75 + total_p * 0.25;
                let step = mu / (self.power[k] + 1e-3);
                let ek = e_fft[k];
                for p in 0..PARTITIONS {
                    let grad = self.x_hist[p][k].conj().mul(ek);
                    self.weights[p][k].re = (self.weights[p][k].re + step * grad.re).clamp(-4.0, 4.0);
                    self.weights[p][k].im = (self.weights[p][k].im + step * grad.im).clamp(-4.0, 4.0);
                }
            }
        }

        // Gentle residual echo attenuation ONLY when learned acoustic echo `y_rms` clearly dominates `err_rms`
        // (never compares acoustic mic amplitude to raw digital loopback volume).
        if self.render_active && y_rms > 0.004 && !double_talk && err_rms < y_rms * 0.55 {
            let gain = (err_rms / (y_rms * 0.65 + 1e-5)).clamp(0.18, 1.0);
            for s in err.iter_mut() {
                *s *= gain;
            }
        }
        err
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_pass_strips_dc_and_passes_speech_band() {
        let mut hp = HighPass80::new(16_000);
        // Feed DC offset + 600 Hz speech tone
        let mut out = Vec::new();
        for i in 0..4000 {
            let t = i as f32 / 16_000.0;
            let x = 0.5 + 0.2 * (2.0 * PI * 600.0 * t).sin();
            out.push(hp.process_sample(x));
        }
        let tail = &out[2000..];
        let mean = tail.iter().sum::<f32>() / tail.len() as f32;
        let rms = (tail.iter().map(|s| s * s).sum::<f32>() / tail.len() as f32).sqrt();
        assert!(mean.abs() < 0.01, "DC bias must be stripped, got mean={mean}");
        assert!(rms > 0.12, "600 Hz speech tone must survive HPF, got rms={rms}");
    }

    #[test]
    fn pbfdaf_cancels_loudspeaker_echo_and_preserves_barge_in() {
        let mut aec = EchoCanceller::new();
        // Deterministic pseudo-speech broadband speaker signal (sum of inharmonic tones)
        let speaker_sample = |i: usize| -> f32 {
            let t = i as f32 / 16_000.0;
            0.12 * (2.0 * PI * 211.0 * t).sin()
                + 0.10 * (2.0 * PI * 487.0 * t).sin()
                + 0.08 * (2.0 * PI * 977.0 * t).sin()
                + 0.06 * (2.0 * PI * 1613.0 * t).sin()
        };
        let delay = 200usize; // 12.5 ms acoustic delay from speaker to mic
        let mut render_buf = vec![0.0f32; 16_000];
        let mut mic_buf = vec![0.0f32; 16_000];
        for i in 0..16_000 {
            render_buf[i] = speaker_sample(i);
            let echo = if i >= delay { 0.45 * render_buf[i - delay] } else { 0.0 };
            mic_buf[i] = echo;
        }

        let mut cleaned = Vec::new();
        for chunk in 0..(16_000 / BLOCK) {
            let s = chunk * BLOCK;
            aec.push_render(&render_buf[s..s + BLOCK]);
            let mut out = Vec::new();
            aec.process_mic(&mic_buf[s..s + BLOCK], &mut out);
            cleaned.extend_from_slice(&out);
        }

        // Measure Echo Return Loss Enhancement (ERLE) on the converged tail (last 0.25s)
        let tail_start = 12_000;
        let mic_e: f32 = mic_buf[tail_start..].iter().map(|s| s * s).sum();
        let err_e: f32 = cleaned[tail_start..].iter().map(|s| s * s).sum();
        let erle_db = 10.0 * (mic_e / err_e.max(1e-9)).log10();
        assert!(erle_db > 12.0, "expected >= 12 dB echo cancellation ERLE, got {erle_db:.1} dB");

        // Now inject simultaneous near-end human barge-in speech and confirm it comes through clearly!
        let mut barge_out = Vec::new();
        for c in 0..20 {
            let base = 16_000 + c * BLOCK;
            let mut r = [0.0f32; BLOCK];
            let mut m = [0.0f32; BLOCK];
            for i in 0..BLOCK {
                let idx = base + i;
                r[i] = speaker_sample(idx);
                let echo = 0.45 * speaker_sample(idx - delay);
                let user = 0.35 * (2.0 * PI * 340.0 * (idx as f32 / 16_000.0)).sin();
                m[i] = echo + user;
            }
            aec.push_render(&r);
            let mut out = Vec::new();
            aec.process_mic(&m, &mut out);
            barge_out.extend_from_slice(&out);
        }
        let barge_rms = (barge_out.iter().map(|s| s * s).sum::<f32>() / barge_out.len() as f32).sqrt();
        assert!(barge_rms > 0.16, "user barge-in voice must survive AEC clearly, got rms={barge_rms:.3}");
    }

    #[test]
    fn scale_invariant_double_talk_preserves_quiet_mic_over_loud_digital_loopback() {
        let mut aec = EchoCanceller::new();
        // Loud full-scale digital loopback (0.30 RMS) with faint acoustic coupling (0.04x -> 0.012 RMS echo),
        // simulating typical Windows desktop speakers + laptop mic!
        let speaker_sample = |i: usize| -> f32 {
            let t = i as f32 / 16_000.0;
            0.25 * (2.0 * PI * 240.0 * t).sin() + 0.22 * (2.0 * PI * 610.0 * t).sin()
        };
        let delay = 160usize;
        for c in 0..80 {
            let base = c * BLOCK;
            let mut r = [0.0f32; BLOCK];
            let mut m = [0.0f32; BLOCK];
            for i in 0..BLOCK {
                let idx = base + i;
                r[i] = speaker_sample(idx);
                m[i] = if idx >= delay { 0.04 * speaker_sample(idx - delay) } else { 0.0 };
            }
            aec.push_render(&r);
            let mut out = Vec::new();
            aec.process_mic(&m, &mut out);
        }
        // Now speak quietly (0.06 amplitude -> ~0.042 RMS, well below raw digital 0.25 RMS!)
        let mut voice_out = Vec::new();
        for c in 80..100 {
            let base = c * BLOCK;
            let mut r = [0.0f32; BLOCK];
            let mut m = [0.0f32; BLOCK];
            for i in 0..BLOCK {
                let idx = base + i;
                r[i] = speaker_sample(idx);
                let echo = 0.04 * speaker_sample(idx - delay);
                let user = 0.06 * (2.0 * PI * 410.0 * (idx as f32 / 16_000.0)).sin();
                m[i] = echo + user;
            }
            aec.push_render(&r);
            let mut out = Vec::new();
            aec.process_mic(&m, &mut out);
            voice_out.extend_from_slice(&out);
        }
        let rms = (voice_out.iter().map(|s| s * s).sum::<f32>() / voice_out.len() as f32).sqrt();
        // True user RMS is 0.06 / sqrt(2) = 0.0424; must survive > 0.032 without being crushed by digital ref_rms!
        assert!(rms > 0.032, "quiet user voice must NOT be attenuated by raw digital loopback level, got rms={rms:.4}");
    }
}
