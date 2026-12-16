// Pradip JARVIS v3.2 (Build #9) — Independent DPAPI-protected Auth Vault, Network Allowlist Guard
// & JARVIS-branded credential store (replaces plaintext ~/.gg/auth.json and "GG Coder" labeling).
// Zero external npm dependencies (uses Node 22/24 built-in crypto, fs, child_process).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

export const JARVIS_OAUTH_BRAND = {
  appName: 'Pradip JARVIS',
  clientLabel: 'Pradip JARVIS Desktop',
  userAgent: 'Pradip-JARVIS/3.2 (Windows NT 10.0; Win64; x64)',
};

export const ALLOWED_LLM_HOSTS = new Set([
  'api.openai.com',
  'auth.openai.com',
  'chatgpt.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'integrate.api.nvidia.com',
  'openrouter.ai',
  'api.cloudflare.com',
  'api.llama.com',
  'api.meta.ai',
  'api.deepgram.com',
  'speech.platform.bing.com',
  'api.open-meteo.com',
  '127.0.0.1',
  'localhost',
  '::1',
]);

/** Verify an outbound endpoint URL belongs strictly to an approved JARVIS AI/speech/local host. */
export function checkAllowedHost(rawUrl, extraHosts = []) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (!['https:', 'http:', 'wss:', 'ws:'].includes(u.protocol)) {
      return { ok: false, host: '', reason: 'unsupported_protocol' };
    }
    const host = u.hostname.toLowerCase();
    const isLocal = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!isLocal && (u.protocol === 'http:' || u.protocol === 'ws:')) {
      return { ok: false, host, reason: 'insecure_remote_protocol' };
    }
    if (ALLOWED_LLM_HOSTS.has(host)) return { ok: true, host };
    for (const h of extraHosts) {
      if (String(h || '').toLowerCase() === host) return { ok: true, host };
    }
    return { ok: false, host, reason: 'host_not_allowlisted' };
  } catch {
    return { ok: false, host: '', reason: 'invalid_url' };
  }
}

function deriveLocalVaultKey(dataDir) {
  const keyFile = path.join(dataDir, '.jarvis-vault.key');
  if (fs.existsSync(keyFile)) {
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(keyFile, key.toString('hex'), { mode: 0o600 });
  return key;
}

function dpapiProtectWin(plainBytes) {
  const b64 = Buffer.from(plainBytes).toString('base64');
  const script = [
    'Add-Type -AssemblyName System.Security',
    `$b = [Convert]::FromBase64String('${b64}')`,
    '$enc = [System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Convert]::ToBase64String($enc)',
  ].join('; ');
  const encCmd = Buffer.from(script, 'utf16le').toString('base64');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encCmd], {
    windowsHide: true,
    timeout: 5000,
    encoding: 'utf8',
  }).trim();
  return Buffer.from(out, 'base64');
}

function dpapiUnprotectWin(encBytes) {
  const b64 = Buffer.from(encBytes).toString('base64');
  const script = [
    'Add-Type -AssemblyName System.Security',
    `$b = [Convert]::FromBase64String('${b64}')`,
    '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Convert]::ToBase64String($dec)',
  ].join('; ');
  const encCmd = Buffer.from(script, 'utf16le').toString('base64');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encCmd], {
    windowsHide: true,
    timeout: 5000,
    encoding: 'utf8',
  }).trim();
  return Buffer.from(out, 'base64');
}

function aesEncrypt(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({ v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64'), ct: ct.toString('base64') });
}

function aesDecrypt(key, raw) {
  const obj = JSON.parse(raw);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(obj.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(obj.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(obj.ct, 'base64')), decipher.final()]).toString('utf8');
}

/**
 * Create JARVIS-native encrypted auth store (`jarvis-auth.bin`) with Windows DPAPI + AES-256-GCM fallback
 * and automatic one-time migration from legacy plaintext `~/.gg/auth.json`.
 */
export function createJarvisAuthVault({
  dataDir,
  platform = process.platform,
  useDpapi = platform === 'win32',
  legacyAuthPath = path.join(os.homedir(), '.gg', 'auth.json'),
} = {}) {
  const vaultFile = path.join(dataDir, 'jarvis-auth.bin');
  let cache = null;

  function loadAll() {
    if (cache) return cache;
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(vaultFile)) {
      try {
        const raw = fs.readFileSync(vaultFile);
        const text = raw.subarray(0, 5).toString('ascii') === 'DPAPI'
          ? dpapiUnprotectWin(raw.subarray(5)).toString('utf8')
          : aesDecrypt(deriveLocalVaultKey(dataDir), raw.toString('utf8'));
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          cache = parsed;
          return cache;
        }
      } catch {
        cache = {};
        return cache;
      }
    }
    cache = {};
    // One-time migration from legacy plaintext ~/.gg/auth.json into encrypted JARVIS vault
    if (legacyAuthPath && fs.existsSync(legacyAuthPath)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(legacyAuthPath, 'utf8'));
        if (legacy && typeof legacy === 'object') {
          cache = { ...legacy, _migratedFromGgAt: Date.now() };
          saveAll(cache);
        }
      } catch {}
    }
    return cache;
  }

  function saveAll(obj) {
    fs.mkdirSync(dataDir, { recursive: true });
    const json = JSON.stringify(obj);
    let payload;
    if (useDpapi) {
      try {
        payload = Buffer.concat([Buffer.from('DPAPI', 'ascii'), dpapiProtectWin(Buffer.from(json, 'utf8'))]);
      } catch {
        payload = Buffer.from(aesEncrypt(deriveLocalVaultKey(dataDir), json), 'utf8');
      }
    } else {
      payload = Buffer.from(aesEncrypt(deriveLocalVaultKey(dataDir), json), 'utf8');
    }
    const tmp = `${vaultFile}.tmp`;
    fs.writeFileSync(tmp, payload, { mode: 0o600 });
    fs.renameSync(tmp, vaultFile);
  }

  return {
    vaultFile,
    get(key) {
      const all = loadAll();
      return all[key] ?? null;
    },
    set(key, value) {
      const all = loadAll();
      all[key] = value;
      saveAll(all);
    },
    delete(key) {
      const all = loadAll();
      if (!(key in all)) return false;
      delete all[key];
      saveAll(all);
      return true;
    },
    keys() {
      return Object.keys(loadAll()).filter((k) => !k.startsWith('_'));
    },
    has(key) {
      return key in loadAll();
    },
    getVaultStatus() {
      const exists = fs.existsSync(vaultFile);
      let mode = useDpapi ? 'Windows DPAPI (CurrentUser)' : 'AES-256-GCM Local Vault';
      if (exists) {
        try {
          const head = fs.readFileSync(vaultFile).subarray(0, 5).toString('ascii');
          mode = head === 'DPAPI' ? 'Windows DPAPI (CurrentUser)' : 'AES-256-GCM Local Vault';
        } catch {}
      }
      return {
        vaultFile,
        exists,
        mode,
        brand: 'Pradip-JARVIS/3.3',
        dpapiActive: mode.startsWith('Windows DPAPI'),
        keyCount: Object.keys(loadAll()).filter((k) => !k.startsWith('_')).length,
        keys: Object.keys(loadAll()).filter((k) => !k.startsWith('_')),
        allowlistedHostCount: ALLOWED_LLM_HOSTS.size,
        netGuardHosts: ALLOWED_LLM_HOSTS.size,
      };
    },
    checkHost: checkAllowedHost,
    brand: { ...JARVIS_OAUTH_BRAND, userAgent: 'Pradip-JARVIS/3.3 (Windows NT 10.0; Win64; x64)' },
  };
}
