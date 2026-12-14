// One-click downloader & verifier for Pradip JARVIS's lightweight Neural VAD + Wake Pack (~4 MB total):
// - Silero VAD v5 ONNX (MIT) — rejects keyboard clicks, fans, TV & background noise
// - OpenWakeWord ONNX (Apache-2.0) — instant <80ms "Hey Jarvis" wake word (<25 MB RAM, works in Low-RAM Cloud STT mode!)
// Reuses the already-bundled onnxruntime.dll via voice-win/src/neural_vad.rs (zero extra dependencies).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const WAKE_MODEL_MANIFEST = [
  {
    file: 'silero_vad.onnx',
    url: 'https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx',
    minBytes: 100_000,
    label: 'Silero VAD v5',
  },
  {
    file: 'melspectrogram.onnx',
    url: 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/melspectrogram.onnx',
    minBytes: 50_000,
    label: 'OpenWakeWord Mel',
  },
  {
    file: 'embedding_model.onnx',
    url: 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/embedding_model.onnx',
    minBytes: 100_000,
    label: 'OpenWakeWord Embedding',
  },
  {
    file: 'hey_jarvis_v0.1.onnx',
    url: 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/hey_jarvis_v0.1.onnx',
    minBytes: 20_000,
    label: 'Hey Jarvis Wake',
  },
];

const HASH_MANIFEST_FILE = 'manifest.sha256.json';

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readRecordedHashes(dir) {
  try {
    const p = path.join(dir, HASH_MANIFEST_FILE);
    if (!existsSync(p)) return {};
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Inspect which neural VAD / OpenWakeWord ONNX files are present and valid on disk.
 * Re-verifies recorded SHA-256 digests when manifest.sha256.json is present so corrupt/truncated files never silently load.
 */
export function checkWakeModels(dir, { manifest = WAKE_MODEL_MANIFEST, verifyHashes = true } = {}) {
  const present = [];
  const missing = [];
  const corrupt = [];
  const hashes = {};
  const recorded = verifyHashes ? readRecordedHashes(dir) : {};
  for (const item of manifest) {
    const p = path.join(dir, item.file);
    try {
      if (!existsSync(p)) {
        missing.push(item.file);
        continue;
      }
      const st = statSync(p);
      if (st.size < item.minBytes) {
        corrupt.push(item.file);
        continue;
      }
      const expected = typeof recorded[item.file] === 'string' ? recorded[item.file] : null;
      if (expected) {
        const actual = sha256Buffer(readFileSync(p));
        hashes[item.file] = actual;
        if (actual !== expected) {
          corrupt.push(item.file);
          continue;
        }
      } else if (verifyHashes && st.size <= 12 * 1024 * 1024) {
        hashes[item.file] = sha256Buffer(readFileSync(p));
      }
      present.push(item.file);
    } catch {
      missing.push(item.file);
    }
  }
  const hasSilero = present.includes('silero_vad.onnx');
  const hasOww = present.includes('melspectrogram.onnx')
    && present.includes('embedding_model.onnx')
    && present.includes('hey_jarvis_v0.1.onnx');
  return {
    ready: hasSilero && hasOww && corrupt.length === 0,
    hasSilero,
    hasOww,
    present,
    missing,
    corrupt,
    hashes,
  };
}

/**
 * Download any missing or corrupt neural VAD / OpenWakeWord ONNX files atomically into `dir`.
 * Records SHA-256 digests into manifest.sha256.json and cleans up any partial `.tmp` files on error.
 */
export async function downloadWakeModels(dir, {
  fetchImpl = fetch,
  onProgress = () => {},
  timeoutMs = 30_000,
  manifest = WAKE_MODEL_MANIFEST,
} = {}) {
  await fs.mkdir(dir, { recursive: true });
  const downloaded = [];
  const recorded = readRecordedHashes(dir);
  const nextHashes = { ...recorded };
  const total = manifest.length;
  for (let i = 0; i < manifest.length; i++) {
    const item = manifest[i];
    const dest = path.join(dir, item.file);
    let cachedValid = false;
    try {
      if (existsSync(dest) && statSync(dest).size >= item.minBytes) {
        const actual = sha256Buffer(readFileSync(dest));
        if (!recorded[item.file] || recorded[item.file] === actual) {
          nextHashes[item.file] = actual;
          cachedValid = true;
        }
      }
    } catch { /* re-download */ }
    if (cachedValid) {
      onProgress({ index: i + 1, total, file: item.file, label: item.label, cached: true });
      continue;
    }
    onProgress({ index: i + 1, total, file: item.file, label: item.label, cached: false });
    const res = await fetchImpl(item.url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Failed downloading ${item.file} (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < item.minBytes) {
      throw new Error(`Downloaded ${item.file} was too small (${buf.length} bytes)`);
    }
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmp, buf);
      await fs.rename(tmp, dest);
    } catch (err) {
      await fs.unlink(tmp).catch(() => {});
      throw err;
    }
    nextHashes[item.file] = sha256Buffer(buf);
    downloaded.push(item.file);
  }
  // Persist SHA-256 manifest atomically so every launch re-verifies all 4 ONNX files.
  const manifestPath = path.join(dir, HASH_MANIFEST_FILE);
  const manifestTmp = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(manifestTmp, JSON.stringify(nextHashes, null, 2) + '\n', 'utf8');
    await fs.rename(manifestTmp, manifestPath);
  } catch {
    await fs.unlink(manifestTmp).catch(() => {});
  }
  return {
    ok: true,
    dir,
    downloaded,
    hashes: nextHashes,
    status: checkWakeModels(dir, { manifest }),
  };
}
