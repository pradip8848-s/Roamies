// Audio in: the default microphone (cpal: WASAPI on Windows, ALSA on Linux, which PipeWire and PulseAudio
// both answer) or a WAV file played in real time (dev tests), both mixed down to mono 16 kHz for Parakeet and
// metered for the listening animation.

use crate::aec::{EchoCanceller, HighPass80};
use crate::{Ev, RATE};
#[cfg(any(windows, target_os = "linux"))]
use crate::log;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Shared health metrics updated from the real-time audio callback without blocking,
/// allowing the main loop to detect WASAPI zombie streams (stalled callbacks), hardware mute,
/// and any real-time lock/channel drops without allocating on the audio thread.
pub struct AudioHealth {
    t0: Instant,
    last_cb_ms: AtomicU64,
    zero_streak: AtomicU32,
    buf_drops: AtomicU64,
    channel_drops: AtomicU64,
    aec_skips: AtomicU64,
}

impl AudioHealth {
    pub fn new() -> Self {
        Self {
            t0: Instant::now(),
            last_cb_ms: AtomicU64::new(0),
            zero_streak: AtomicU32::new(0),
            buf_drops: AtomicU64::new(0),
            channel_drops: AtomicU64::new(0),
            aec_skips: AtomicU64::new(0),
        }
    }

    pub fn touch(&self, all_zero: bool) {
        let now_ms = self.t0.elapsed().as_millis() as u64;
        self.last_cb_ms.store(now_ms, Ordering::Relaxed);
        if all_zero {
            self.zero_streak.fetch_add(1, Ordering::Relaxed);
        } else {
            self.zero_streak.store(0, Ordering::Relaxed);
        }
    }

    pub fn record_buf_drop(&self) {
        self.buf_drops.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_channel_drop(&self) {
        self.channel_drops.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_aec_skip(&self) {
        self.aec_skips.fetch_add(1, Ordering::Relaxed);
    }

    /// Atomically drain diagnostic drop counters (buf_drops, channel_drops, aec_skips) for 1 Hz logging.
    pub fn take_drops(&self) -> (u64, u64, u64) {
        (
            self.buf_drops.swap(0, Ordering::Relaxed),
            self.channel_drops.swap(0, Ordering::Relaxed),
            self.aec_skips.swap(0, Ordering::Relaxed),
        )
    }

    /// True when the mic is delivering healthy periodic callbacks of exact zeros (e.g., hardware mute switch).
    /// Separate from is_zombie() so hardware-muting a headset NEVER triggers a 3-second WASAPI reopen loop!
    pub fn is_muted(&self) -> bool {
        self.zero_streak.load(Ordering::Relaxed) >= 250
    }

    /// True ONLY if WASAPI callbacks actually stalled for >2.8s after startup (sleep/wake, BT HFP switch, device loss).
    pub fn is_zombie(&self) -> bool {
        let now_ms = self.t0.elapsed().as_millis() as u64;
        let last = self.last_cb_ms.load(Ordering::Relaxed);
        if now_ms < 3000 {
            return false;
        }
        (last > 0 && now_ms.saturating_sub(last) > 2800) || (last == 0 && now_ms > 3500)
    }
}

/// Mono, any rate in, 16 kHz out. Each output sample averages the input it covers (a box filter),
/// which is enough anti-aliasing for speech.
pub struct Resampler {
    step: f64,
    next: f64,
    base: usize,
    hist: Vec<f32>,
}

impl Resampler {
    pub fn new(rate: u32) -> Self {
        Resampler { step: rate as f64 / RATE as f64, next: 0.0, base: 0, hist: Vec::new() }
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.step == 1.0 {
            return out.extend_from_slice(input);
        }
        self.hist.extend_from_slice(input);
        let half = (self.step / 2.0).max(0.5);
        loop {
            let lo = (self.next - half).floor().max(0.0) as usize;
            let hi = (self.next + half).ceil() as usize;
            if hi > self.base + self.hist.len() {
                break;
            }
            let s = &self.hist[lo - self.base..hi - self.base];
            out.push(s.iter().sum::<f32>() / s.len() as f32);
            self.next += self.step;
        }
        let keep = ((self.next - half).floor().max(0.0) as usize).max(self.base);
        self.hist.drain(..keep - self.base);
        self.base = keep;
    }
}

/// Where captured audio goes: the take buffer (16 kHz mono), optional AEC echo removal, and bounded event dispatch.
pub struct Sink {
    buf: Arc<Mutex<Vec<f32>>>,
    tx: SyncSender<Ev>,
    resampler: Option<Resampler>,
    hpf: HighPass80,
    aec: Option<Arc<Mutex<EchoCanceller>>>,
    aec_active: Arc<AtomicBool>,
    health: Arc<AudioHealth>,
    channels: usize,
    ch_energy: Vec<f32>,
    mono: Vec<f32>,
    out: Vec<f32>,
    cleaned: Vec<f32>,
}

impl Sink {
    pub fn new(
        buf: Arc<Mutex<Vec<f32>>>,
        tx: SyncSender<Ev>,
        aec: Option<Arc<Mutex<EchoCanceller>>>,
        aec_active: Arc<AtomicBool>,
        health: Arc<AudioHealth>,
    ) -> Self {
        Sink {
            buf,
            tx,
            resampler: None,
            hpf: HighPass80::new(RATE),
            aec,
            aec_active,
            health,
            channels: 1,
            ch_energy: vec![0.0],
            mono: Vec::new(),
            out: Vec::new(),
            cleaned: Vec::new(),
        }
    }

    fn start(&mut self, rate: u32, channels: usize) {
        self.resampler = Some(Resampler::new(rate));
        self.hpf = HighPass80::new(RATE);
        self.channels = channels.max(1);
        self.ch_energy = vec![0.0; self.channels];
    }

    /// Interleaved samples at the rate and channel count given to start().
    /// Uses best-channel selection on multi-channel laptop mic arrays (prevents -6 to -12 dB phase cancellation),
    /// removes DC/rumble with 80 Hz HPF, runs optional PBFDAF AEC against WASAPI loopback, and never blocks.
    pub fn feed(&mut self, data: &[f32]) {
        let ch = self.channels;
        self.mono.clear();
        if ch == 1 {
            self.mono.extend_from_slice(data);
        } else {
            let frames = data.len() / ch;
            if frames == 0 {
                return;
            }
            for c in 0..ch {
                let mut e = 0.0f32;
                for f in 0..frames {
                    let s = data[f * ch + c];
                    e += s * s;
                }
                let rms = (e / frames as f32).sqrt();
                self.ch_energy[c] = self.ch_energy[c] * 0.85 + rms * 0.15;
            }
            let best_ch = self
                .ch_energy
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.total_cmp(b.1))
                .map(|(i, _)| i)
                .unwrap_or(0);
            self.mono.reserve(frames);
            for f in 0..frames {
                self.mono.push(data[f * ch + best_ch]);
            }
        }
        if self.mono.is_empty() {
            return;
        }
        let all_zero = self.mono.iter().all(|&s| s == 0.0);
        self.health.touch(all_zero);

        self.out.clear();
        if let Some(r) = self.resampler.as_mut() {
            r.push(&self.mono, &mut self.out);
        }
        if self.out.is_empty() {
            return;
        }
        // Strip DC bias & <80 Hz rumble before AEC and RMS metering
        self.hpf.process_slice(&mut self.out);

        // Apply PBFDAF acoustic echo cancellation ONLY while JARVIS is actively speaking (Phase::Speaking).
        // Bypassing AEC during quiet Wake/HandsFree eliminates 125 Hz idle FFT CPU burn completely.
        let processed: &[f32] = if self.aec_active.load(Ordering::Relaxed) {
            if let Some(aec_arc) = &self.aec {
                if let Ok(mut aec) = aec_arc.lock() {
                    aec.process_mic(&self.out, &mut self.cleaned);
                    if self.cleaned.is_empty() {
                        return;
                    }
                    &self.cleaned
                } else {
                    self.health.record_aec_skip();
                    &self.out
                }
            } else {
                &self.out
            }
        } else {
            &self.out
        };

        let rms = (processed.iter().map(|s| s * s).sum::<f32>() / processed.len() as f32).sqrt();
        // Same scale as the Mac helper: about -55 dB is silence, -15 dB is loud speech.
        let level = ((20.0 * rms.max(1e-7).log10() as f64 + 55.0) / 40.0).clamp(0.0, 1.0);
        // Non-blocking append so WASAPI audio thread never stalls on lock contention; drops are counted for 1 Hz logging.
        if let Ok(mut guard) = self.buf.try_lock() {
            guard.extend_from_slice(processed);
        } else {
            self.health.record_buf_drop();
        }
        // Bounded try_send prevents unbounded memory growth if main thread stalls during model warm-up or sleep.
        if let Err(TrySendError::Full(_)) = self.tx.try_send(Ev::AudioChunk { level, samples: processed.to_vec() }) {
            self.health.record_channel_drop();
        }
    }
}

/// Why the microphone didn't open or stopped: "missing", "busy", "blocked", "lost" or "failed", with the
/// system's own words. The app turns the reason into what the Roamie says.
#[derive(Debug, Clone, PartialEq)]
pub struct MicError {
    pub reason: &'static str,
    pub detail: String,
}

impl MicError {
    pub fn new(reason: &'static str, detail: impl Into<String>) -> Self {
        MicError { reason, detail: detail.into() }
    }
}

// E_ACCESSDENIED, which cpal passes on as an unclassified backend error: what a Windows desktop app gets when a
// privacy switch, a policy or security software keeps it off the microphone.
#[cfg(any(windows, target_os = "linux"))]
const ACCESS_DENIED: &str = "(os error -2147024891)";

/// A cpal error as a MicError, or None for a glitch the stream carries on through (a dropped buffer, a refused
/// priority boost, a rerouted default), which must not end the take. `opening`: while starting, not mid-take.
#[cfg(any(windows, target_os = "linux"))]
pub fn mic_problem(e: &cpal::Error, opening: bool) -> Option<MicError> {
    use cpal::ErrorKind::*;
    let detail = e.to_string();
    let reason = match e.kind() {
        Xrun | RealtimeDenied | DeviceChanged => return None,
        PermissionDenied => "blocked",
        _ if detail.contains(ACCESS_DENIED) => "blocked",
        DeviceBusy => "busy",
        DeviceNotAvailable if opening => "missing",
        DeviceNotAvailable | StreamInvalidated => "lost",
        _ => "failed",
    };
    Some(MicError { reason, detail })
}

#[cfg(any(windows, target_os = "linux"))]
fn open_failed(e: cpal::Error) -> MicError {
    mic_problem(&e, true).unwrap_or_else(|| MicError::new("failed", e.to_string()))
}

/// Recording stops when this is dropped (closes both mic capture and optional WASAPI loopback reference).
pub struct Source {
    #[cfg(any(windows, target_os = "linux"))]
    _stream: Option<cpal::Stream>,
    #[cfg(windows)]
    _loopback: Option<cpal::Stream>,
    stop: Arc<AtomicBool>,
    pub health: Arc<AudioHealth>,
}

impl Drop for Source {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

pub fn read_wav(path: &Path) -> Result<(Vec<f32>, u32), String> {
    let mut r = hound::WavReader::open(path).map_err(|e| e.to_string())?;
    let spec = r.spec();
    let raw: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => r.samples::<f32>().map(|s| s.unwrap_or(0.0)).collect(),
        hound::SampleFormat::Int => {
            let scale = (1i64 << (spec.bits_per_sample - 1)) as f32;
            r.samples::<i32>().map(|s| s.unwrap_or(0) as f32 / scale).collect()
        }
    };
    let ch = spec.channels.max(1) as usize;
    let mono: Vec<f32> = raw.chunks(ch).map(|f| f.iter().sum::<f32>() / f.len() as f32).collect();
    let mut out = Vec::new();
    Resampler::new(spec.sample_rate).push(&mono, &mut out);
    Ok((out, RATE))
}

/// Dev stand-in for the mic: plays a WAV into the sink at real speed, then silence until stopped.
pub fn play_file(path: &Path, mut sink: Sink) -> Result<Source, String> {
    let (samples, _) = read_wav(path)?;
    let health = sink.health.clone();
    sink.start(RATE, 1);
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    std::thread::spawn(move || {
        let chunk = RATE as usize / 50;
        let silence = vec![0.0f32; chunk];
        let mut i = 0;
        while !stop2.load(Ordering::Relaxed) {
            let piece = if i < samples.len() { &samples[i..(i + chunk).min(samples.len())] } else { &silence[..] };
            sink.feed(piece);
            i += chunk;
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    });
    Ok(Source {
        #[cfg(any(windows, target_os = "linux"))]
        _stream: None,
        #[cfg(windows)]
        _loopback: None,
        stop,
        health,
    })
}

#[cfg(any(windows, target_os = "linux"))]
pub fn has_input() -> bool {
    use cpal::traits::HostTrait;
    cpal::default_host().default_input_device().is_some()
}

/// The mic picked in the panel, by name (cpal has no id that survives a replug); None is the default.
pub static CHOSEN: Mutex<Option<String>> = Mutex::new(None);

/// Names once each, in the order listed: the picker can't tell two mics with one name apart anyway.
#[cfg(any(windows, target_os = "linux", test))]
pub fn unique(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    names.into_iter().filter(|n| !n.is_empty() && seen.insert(n.clone())).collect()
}

#[cfg(any(windows, target_os = "linux"))]
fn name_of(d: &cpal::Device) -> Option<String> {
    use cpal::traits::DeviceTrait;
    d.description().ok().map(|x| x.name().to_owned())
}

/// {"type":"mics"}: every input by name, the default's, and the pick (the panel's mic picker).
#[cfg(any(windows, target_os = "linux"))]
pub fn mics() -> serde_json::Value {
    use cpal::traits::HostTrait;
    let host = cpal::default_host();
    let names = unique(host.input_devices().map(|l| l.filter_map(|d| name_of(&d)).collect::<Vec<_>>()).unwrap_or_default());
    let list: Vec<_> = names.iter().map(|n| serde_json::json!({ "id": n, "name": n })).collect();
    let default = host.default_input_device().and_then(|d| name_of(&d)).unwrap_or_default();
    serde_json::json!({ "type": "mics", "list": list, "default": default, "chosen": CHOSEN.lock().unwrap().clone().unwrap_or_default() })
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn mics() -> serde_json::Value {
    serde_json::json!({ "type": "mics", "list": [], "default": "", "chosen": "" })
}

/// Every microphone the system lists, the default one, and the format each records in, or why it can't (--devices,
/// for diagnostics reports).
#[cfg(any(windows, target_os = "linux"))]
pub fn devices() -> serde_json::Value {
    use cpal::traits::{DeviceTrait, HostTrait};
    use serde_json::json;
    let host = cpal::default_host();
    let about = |d: &cpal::Device| {
        let name = d.description().map(|x| x.name().to_owned()).unwrap_or_else(|e| format!("(no name: {e})"));
        match d.default_input_config() {
            Ok(c) => json!({ "name": name, "format": format!("{:?} {} Hz {} ch", c.sample_format(), c.sample_rate(), c.channels()) }),
            Err(e) => {
                let p = open_failed(e);
                json!({ "name": name, "error": p.detail, "reason": p.reason })
            }
        }
    };
    let inputs = match host.input_devices() {
        Ok(list) => json!(list.map(|d| about(&d)).collect::<Vec<_>>()),
        Err(e) => json!({ "error": e.to_string() }),
    };
    json!({ "type": "devices", "host": host.id().name(), "default": host.default_input_device().map(|d| about(&d)), "inputs": inputs })
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn devices() -> serde_json::Value {
    serde_json::json!({ "type": "devices", "unsupported": true })
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn has_input() -> bool {
    false
}

/// Windows WASAPI Render Loopback capture via cpal 0.18: feeds speaker audio into our PBFDAF AEC so
/// hands-free speaker barge-in works cleanly without headphones. Optional and non-fatal if unavailable.
#[cfg(windows)]
fn open_loopback(aec: Arc<Mutex<EchoCanceller>>, aec_active: Arc<AtomicBool>) -> Option<cpal::Stream> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{FromSample, SampleFormat, SizedSample, I24, U24};

    fn build_lb<T>(
        dev: &cpal::Device,
        cfg: cpal::StreamConfig,
        channels: usize,
        rate: u32,
        aec: Arc<Mutex<EchoCanceller>>,
        aec_active: Arc<AtomicBool>,
    ) -> Result<cpal::Stream, cpal::Error>
    where
        T: SizedSample,
        f32: FromSample<T>,
    {
        let mut resampler = Resampler::new(rate);
        let mut mono = Vec::new();
        let mut out16 = Vec::new();
        dev.build_input_stream::<T, _, _>(
            cfg,
            move |data: &[T], _| {
                // Zero-CPU idle bypass: do not resample or lock AEC unless JARVIS is actively speaking.
                if !aec_active.load(Ordering::Relaxed) {
                    return;
                }
                mono.clear();
                let ch = channels.max(1);
                let mut sum_sq = 0.0f32;
                for f in data.chunks(ch) {
                    let s = f.iter().map(|&x| x.to_sample::<f32>()).sum::<f32>() / f.len() as f32;
                    sum_sq += s * s;
                    mono.push(s);
                }
                // Drop dead-silent speaker frames so AEC doesn't run FFTs on zeros between sentences.
                if mono.is_empty() || sum_sq < 1e-8 * (mono.len() as f32) {
                    return;
                }
                out16.clear();
                resampler.push(&mono, &mut out16);
                if !out16.is_empty() {
                    if let Ok(mut guard) = aec.lock() {
                        guard.push_render(&out16);
                    }
                }
            },
            |_e| {},
            None,
        )
    }

    let host = cpal::default_host();
    let out_dev = host.default_output_device()?;
    let supported = out_dev.default_output_config().ok()?;
    let rate = supported.sample_rate();
    let channels = supported.channels() as usize;
    let format = supported.sample_format();
    let cfg: cpal::StreamConfig = supported.into();
    let stream = match format {
        SampleFormat::F32 => build_lb::<f32>(&out_dev, cfg, channels, rate, aec, aec_active),
        SampleFormat::I16 => build_lb::<i16>(&out_dev, cfg, channels, rate, aec, aec_active),
        SampleFormat::I24 => build_lb::<I24>(&out_dev, cfg, channels, rate, aec, aec_active),
        SampleFormat::I32 => build_lb::<i32>(&out_dev, cfg, channels, rate, aec, aec_active),
        SampleFormat::U16 => build_lb::<u16>(&out_dev, cfg, channels, rate, aec, aec_active),
        SampleFormat::U24 => build_lb::<U24>(&out_dev, cfg, channels, rate, aec, aec_active),
        _ => return None,
    }
    .ok()?;
    stream.play().ok()?;
    log("WASAPI speaker loopback active (speech-gated AEC barge-in enabled)");
    Some(stream)
}

#[cfg(any(windows, target_os = "linux"))]
pub fn open_mic(mut sink: Sink) -> Result<Source, MicError> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{FromSample, SampleFormat, SizedSample, I24, U24};

    fn build<T>(
        dev: &cpal::Device,
        cfg: cpal::StreamConfig,
        batch_samples: usize,
        mut sink: Sink,
        err_tx: SyncSender<Ev>,
    ) -> Result<cpal::Stream, cpal::Error>
    where
        T: SizedSample,
        f32: FromSample<T>,
    {
        let mut tmp = Vec::with_capacity(batch_samples.saturating_mul(2));
        dev.build_input_stream::<T, _, _>(
            cfg,
            move |data: &[T], _| {
                tmp.extend(data.iter().map(|&s| s.to_sample::<f32>()));
                // Batch 10ms WASAPI callbacks into ~32ms (512 @ 16kHz) frames to cut wakeups 3x and match Silero VAD.
                if tmp.len() >= batch_samples {
                    sink.feed(&tmp);
                    tmp.clear();
                }
            },
            move |e| {
                if let Some(p) = mic_problem(&e, false) {
                    let _ = err_tx.try_send(Ev::AudioFailed(p));
                }
            },
            None,
        )
    }

    // The picked mic while it's plugged in, else the default.
    let host = cpal::default_host();
    let chosen = CHOSEN.lock().unwrap().clone();
    let picked = chosen.and_then(|want| host.input_devices().ok()?.find(|d| name_of(d).as_deref() == Some(want.as_str())));
    let dev = picked.or_else(|| host.default_input_device()).ok_or_else(|| MicError::new("missing", "no default input device"))?;
    let supported = dev.default_input_config().map_err(open_failed)?;
    let health = sink.health.clone();
    let aec_active = sink.aec_active.clone();
    #[cfg(windows)]
    let loopback = sink.aec.clone().and_then(|aec| open_loopback(aec, aec_active));
    let rate = supported.sample_rate();
    let ch = supported.channels() as usize;
    let batch_samples = ((rate as usize * ch.max(1)) * 32 / 1000).max(ch.max(1));
    sink.start(rate, ch);
    let err_tx = sink.tx.clone();
    let format = supported.sample_format();
    let cfg: cpal::StreamConfig = supported.into();
    let stream = match format {
        SampleFormat::F32 => build::<f32>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::F64 => build::<f64>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::I8 => build::<i8>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::I16 => build::<i16>(&dev, cfg, batch_samples, sink, err_tx),
        // 24-bit mics (some USB and studio interfaces) come through as I24.
        SampleFormat::I24 => build::<I24>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::I32 => build::<i32>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::I64 => build::<i64>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::U8 => build::<u8>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::U16 => build::<u16>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::U24 => build::<U24>(&dev, cfg, batch_samples, sink, err_tx),
        SampleFormat::U32 => build::<u32>(&dev, cfg, batch_samples, sink, err_tx),
        other => return Err(MicError::new("failed", format!("unsupported sample format {other:?}"))),
    }
    .map_err(open_failed)?;
    stream.play().map_err(open_failed)?;
    log("microphone on");
    Ok(Source {
        _stream: Some(stream),
        #[cfg(windows)]
        _loopback: loopback,
        stop: Arc::new(AtomicBool::new(false)),
        health,
    })
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn open_mic(_sink: Sink) -> Result<Source, MicError> {
    Err(MicError::new("failed", "the microphone is only wired up on Windows and Linux (use --test-audio)"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resamples_48k_to_16k_in_any_chunking() {
        let input: Vec<f32> = (0..48_000).map(|i| (i as f32 * 0.001).sin()).collect();
        let mut whole = Vec::new();
        Resampler::new(48_000).push(&input, &mut whole);
        let mut pieces = Vec::new();
        let mut r = Resampler::new(48_000);
        for c in input.chunks(441) {
            r.push(c, &mut pieces);
        }
        assert!((15_990..=16_000).contains(&whole.len()), "{}", whole.len());
        assert_eq!(whole, pieces);
        // A slow sine survives the box filter almost unchanged.
        assert!((whole[8000] - input[24_000]).abs() < 0.01);
    }

    #[test]
    fn resamples_44k1_and_passes_16k_through() {
        let mut out = Vec::new();
        Resampler::new(44_100).push(&vec![0.5; 44_100], &mut out);
        assert!((15_990..=16_000).contains(&out.len()), "{}", out.len());
        assert!(out.iter().all(|s| (s - 0.5).abs() < 1e-6));
        let mut same = Vec::new();
        Resampler::new(16_000).push(&[0.1, 0.2, 0.3], &mut same);
        assert_eq!(same, vec![0.1, 0.2, 0.3]);
    }

    #[test]
    fn hardware_mute_is_not_classified_as_zombie() {
        let health = AudioHealth::new();
        for _ in 0..300 {
            health.touch(true);
        }
        assert!(health.is_muted(), "300 consecutive zero callbacks flag hardware mute");
        assert!(!health.is_zombie(), "hardware mute with active callbacks must NOT trigger zombie reopen loop");
        health.touch(false);
        assert!(!health.is_muted(), "any non-zero audio frame clears hardware mute state");
    }

    #[test]
    fn sink_counts_buf_and_channel_drops_without_blocking() {
        let buf = Arc::new(Mutex::new(Vec::new()));
        let (tx, _rx) = std::sync::mpsc::sync_channel::<Ev>(1);
        let health = Arc::new(AudioHealth::new());
        let mut sink = Sink::new(buf.clone(), tx, None, Arc::new(AtomicBool::new(false)), health.clone());
        sink.start(RATE, 1);
        let frame = vec![0.25f32; 160];
        // First feed fills channel slot 1; second feed hits full channel while buf lock is held.
        sink.feed(&frame);
        let _lock = buf.lock().unwrap();
        sink.feed(&frame);
        drop(_lock);
        let (buf_drops, ch_drops, aec_skips) = health.take_drops();
        assert_eq!(buf_drops, 1, "contended buffer try_lock drop counted");
        assert_eq!(ch_drops, 1, "bounded sync_channel full drop counted");
        assert_eq!(aec_skips, 0);
        assert_eq!(health.take_drops(), (0, 0, 0), "take_drops atomically resets counters");
    }

    // Each failure gets the reason the user is told; glitches must not end a take ("I can't find a microphone").
    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn mic_errors_get_a_reason_and_glitches_are_ignored() {
        use cpal::{Error, ErrorKind};
        for kind in [ErrorKind::Xrun, ErrorKind::RealtimeDenied, ErrorKind::DeviceChanged] {
            assert_eq!(mic_problem(&kind.into(), false), None, "{kind:?} mid-take is a glitch");
        }
        let reason = |e: Error, opening| mic_problem(&e, opening).map(|p| p.reason);
        assert_eq!(reason(ErrorKind::DeviceBusy.into(), true), Some("busy"));
        assert_eq!(reason(ErrorKind::PermissionDenied.into(), true), Some("blocked"));
        // How cpal words E_ACCESSDENIED from WASAPI (an io::Error from the HRESULT).
        let denied = std::io::Error::from_raw_os_error(0x8007_0005_u32 as i32).to_string();
        assert_eq!(reason(Error::with_message(ErrorKind::BackendError, denied), true), Some("blocked"));
        assert_eq!(reason(ErrorKind::DeviceNotAvailable.into(), true), Some("missing"));
        assert_eq!(reason(ErrorKind::DeviceNotAvailable.into(), false), Some("lost"), "unplugged mid-take");
        assert_eq!(reason(ErrorKind::StreamInvalidated.into(), false), Some("lost"));
        let other = mic_problem(&Error::with_message(ErrorKind::BackendError, "boom"), true).expect("a failure");
        assert_eq!((other.reason, other.detail.as_str()), ("failed", "boom"));
        assert_eq!(open_failed(ErrorKind::Xrun.into()).reason, "failed", "nothing that stops opening is ignored");
    }
}
