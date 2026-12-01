// Free 100% offline Windows SAPI speech synthesis (zero API keys, zero cloud cost).
// Uses PowerShell with UTF-16LE -EncodedCommand and windowsHide: true (immune to shell injection).
import { spawn } from 'node:child_process';

/** Strip markdown/code noise and clamp length so spoken replies stay crisp and natural. */
export function cleanForSpeech(text, maxChars = 600) {
  const s = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > maxChars ? `${s.slice(0, maxChars).trim()}...` : s;
}

/** Build a safe base64 UTF-16LE PowerShell -EncodedCommand script for Windows SAPI. */
export function buildSapiEncodedCommand(text, { rate = 1 } = {}) {
  const clean = cleanForSpeech(text);
  const b64Text = Buffer.from(clean, 'utf8').toString('base64');
  const clampedRate = Math.max(-5, Math.min(5, Math.round(Number(rate) || 0)));
  const ps = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `$s.Rate = ${clampedRate}`,
    '$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Name -match "George|David|Ryan|Mark|Guy|James" } | Select-Object -First 1',
    'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
    `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'))`,
    '$s.Speak($txt)',
  ].join('; ');
  return Buffer.from(ps, 'utf16le').toString('base64');
}

/** Build a safe PowerShell -EncodedCommand to send a Windows virtual media/volume key. */
export function buildMediaKeyEncodedCommand(vkCode, repeat = 1) {
  const vk = Number(vkCode) & 0xff;
  const times = Math.max(1, Math.min(10, Math.round(Number(repeat) || 1)));
  const ps = [
    'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class K { [DllImport(\\"user32.dll\\")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }"',
    `1..${times} | ForEach-Object { [K]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero); [K]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero) }`,
  ].join('; ');
  return Buffer.from(ps, 'utf16le').toString('base64');
}

export function createWindowsSapiSpeaker({ platform = process.platform, spawnImpl = spawn } = {}) {
  let active = null;

  function stop() {
    if (!active) return;
    try { active.kill(); } catch {}
    active = null;
  }

  function speak(text, { rate = 1, onDone = () => {} } = {}) {
    if (platform !== 'win32') return false;
    const clean = cleanForSpeech(text);
    if (!clean) return false;
    stop();
    const encoded = buildSapiEncodedCommand(clean, { rate });
    try {
      const child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: 'ignore',
      });
      active = child;
      child.on('exit', () => {
        if (active === child) active = null;
        onDone();
      });
      child.on('error', () => {
        if (active === child) active = null;
        onDone();
      });
      return true;
    } catch {
      onDone();
      return false;
    }
  }

  function sendMediaKey(vkCode, repeat = 1) {
    if (platform !== 'win32') return false;
    const encoded = buildMediaKeyEncodedCommand(vkCode, repeat);
    try {
      spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  }

  return { speak, stop, sendMediaKey, isSpeaking: () => active !== null };
}
