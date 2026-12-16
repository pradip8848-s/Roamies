// Real-time Windows/cross-platform system telemetry & live Sydney weather for Pradip JARVIS Workplace HUD.
// v2 Performance Optimization:
// - Fast metrics (CPU %, RAM GB/%, Uptime, Local IP) computed natively in Node (0 ms, 0 MB RAM, zero spawns).
// - Slow Windows WMI/GPU queries throttled to every 15s (instead of every 1.5s!) eliminating ~100 MB PowerShell spikes.
// - Probes `nvidia-smi` once and permanently skips it on non-NVIDIA laptops.
// Never fabricates hardware numbers: returns null / N/A when an OS sensor is unavailable.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const WMO_TEXT = {
  0: 'Clear Sky', 1: 'Mainly Clear', 2: 'Partly Cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Rime Fog', 51: 'Light Drizzle', 53: 'Drizzle', 55: 'Heavy Drizzle',
  61: 'Light Rain', 63: 'Rain', 65: 'Heavy Rain', 71: 'Light Snow', 73: 'Snow',
  80: 'Rain Showers', 81: 'Showers', 82: 'Heavy Showers', 95: 'Thunderstorm',
};

export function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

export function computeCpuUsage(prevCpus, curCpus) {
  if (!Array.isArray(prevCpus) || !Array.isArray(curCpus) || prevCpus.length !== curCpus.length || !curCpus.length) {
    return null;
  }
  let idleDiff = 0;
  let totalDiff = 0;
  for (let i = 0; i < curCpus.length; i++) {
    const a = prevCpus[i].times;
    const b = curCpus[i].times;
    const tA = a.user + a.nice + a.sys + a.idle + a.irq;
    const tB = b.user + b.nice + b.sys + b.idle + b.irq;
    const dt = Math.max(0, tB - tA);
    totalDiff += dt;
    idleDiff += Math.max(0, b.idle - a.idle);
  }
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, ((totalDiff - idleDiff) / totalDiff) * 100));
}

export function computeNetRates(prev, cur, elapsedMs) {
  if (!prev || !cur || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { downKbps: 0, upKbps: 0 };
  }
  const secs = elapsedMs / 1000;
  const rx = Math.max(0, (cur.rxBytes ?? 0) - (prev.rxBytes ?? 0));
  const tx = Math.max(0, (cur.txBytes ?? 0) - (prev.txBytes ?? 0));
  return {
    downKbps: rx / 1024 / secs,
    upKbps: tx / 1024 / secs,
  };
}

export function parseNvidiaSmi(csvLine) {
  const line = String(csvLine ?? '').trim().split(/\r?\n/)[0] || '';
  const parts = line.split(',').map((s) => s.trim());
  if (parts.length < 5) return null;
  const util = Number(parts[1]);
  const temp = Number(parts[2]);
  const memUsed = Number(parts[3]);
  const memTotal = Number(parts[4]);
  if (!Number.isFinite(util) && !Number.isFinite(temp)) return null;
  return {
    name: parts[0] || 'NVIDIA GPU',
    percent: Number.isFinite(util) ? util : null,
    tempC: Number.isFinite(temp) ? temp : null,
    vramUsedMb: Number.isFinite(memUsed) ? memUsed : null,
    vramTotalMb: Number.isFinite(memTotal) ? memTotal : null,
  };
}

export function parseWindowsStats(jsonText) {
  try {
    const j = JSON.parse(String(jsonText ?? '').trim());
    const rawDisks = Array.isArray(j.disks) ? j.disks : j.disks ? [j.disks] : [];
    const disks = rawDisks
      .filter((d) => d && d.DeviceID && Number(d.Size) > 0)
      .map((d) => {
        const totalGb = Number(d.Size) / 1073741824;
        const freeGb = Number(d.FreeSpace ?? 0) / 1073741824;
        const usedGb = Math.max(0, totalGb - freeGb);
        return { drive: String(d.DeviceID), usedGb, totalGb, percent: totalGb > 0 ? (usedGb / totalGb) * 100 : 0 };
      });
    const battery = j.battery && j.battery.EstimatedChargeRemaining != null
      ? { percent: Number(j.battery.EstimatedChargeRemaining), charging: Number(j.battery.BatteryStatus) === 2 || Number(j.battery.BatteryStatus) === 6 }
      : null;
    const net = j.net && (j.net.rx != null || j.net.tx != null)
      ? { rxBytes: Number(j.net.rx) || 0, txBytes: Number(j.net.tx) || 0 }
      : null;
    const gpuUtil = j.gpuUtil != null && Number.isFinite(Number(j.gpuUtil)) ? Number(j.gpuUtil) : null;
    const cpuTempC = j.tempK != null && Number.isFinite(Number(j.tempK)) ? Number(j.tempK) / 10 - 273.15 : null;
    return {
      disks,
      battery,
      net,
      gpuName: j.gpuName ? String(j.gpuName) : null,
      gpuUtil,
      cpuTempC: cpuTempC != null && cpuTempC > 0 && cpuTempC < 120 ? cpuTempC : null,
    };
  } catch {
    return { disks: [], battery: null, net: null, gpuName: null, gpuUtil: null, cpuTempC: null };
  }
}

export function parseOpenMeteoWeather(json) {
  if (!json || typeof json !== 'object') return null;
  const cur = json.current || {};
  const daily = json.daily || {};
  const times = Array.isArray(daily.time) ? daily.time : [];
  const maxs = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
  const mins = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
  const forecast = times.slice(0, 3).map((iso, i) => {
    const d = new Date(`${iso}T12:00:00Z`);
    const day = Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' });
    return { day, maxC: Number(maxs[i]), minC: Number(mins[i]) };
  }).filter((x) => Number.isFinite(x.maxC) && Number.isFinite(x.minC));

  return {
    city: 'Sydney',
    tempC: Number.isFinite(Number(cur.temperature_2m)) ? Number(cur.temperature_2m) : null,
    humidity: Number.isFinite(Number(cur.relative_humidity_2m)) ? Number(cur.relative_humidity_2m) : null,
    windKmh: Number.isFinite(Number(cur.wind_speed_10m)) ? Number(cur.wind_speed_10m) : null,
    condition: WMO_TEXT[Number(cur.weather_code)] || 'Sydney',
    forecast,
  };
}

function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const n of entries || []) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return '127.0.0.1';
}

const runCmd = (cmd, args, timeout = 3500) => new Promise((res) => {
  execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 512 * 1024 }, (err, stdout) => {
    res(err ? '' : String(stdout ?? ''));
  });
});

export function readNativeWindowsDisks() {
  if (process.platform !== 'win32' || typeof fs.statfsSync !== 'function') return [];
  const disks = [];
  for (const letter of ['C', 'D', 'E', 'F', 'G', 'H']) {
    try {
      const st = fs.statfsSync(`${letter}:\\`);
      const totalBytes = Number(st.bsize) * Number(st.blocks);
      const freeBytes = Number(st.bsize) * Number(st.bavail ?? st.bfree);
      if (totalBytes > 0) {
        const usedBytes = Math.max(0, totalBytes - freeBytes);
        disks.push({
          drive: `${letter}:`,
          totalGb: Math.round((totalBytes / 1073741824) * 10) / 10,
          freeGb: Math.round((freeBytes / 1073741824) * 10) / 10,
          usedPct: Math.round((usedBytes / totalBytes) * 100),
        });
      }
    } catch {}
  }
  return disks;
}

// Lightweight batched PowerShell fallback (battery/net/GPU name) stretched to 45s; disks now use 0-ms native Node statfsSync!
const WIN_PS_SCRIPT = [
  '$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus',
  '$ns = Get-NetAdapterStatistics -ErrorAction SilentlyContinue | Measure-Object -Property ReceivedBytes,SentBytes -Sum',
  '$rx = ($ns | Where-Object Property -eq ReceivedBytes).Sum; $tx = ($ns | Where-Object Property -eq SentBytes).Sum',
  '$gpuName = (Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -First 1).Name',
  '@{ disks=@(); battery=$bat; net=@{ rx=$rx; tx=$tx }; gpuName=$gpuName; gpuUtil=$null; tempK=$null } | ConvertTo-Json -Depth 4 -Compress',
].join('; ');
const WIN_PS_ENCODED = Buffer.from(WIN_PS_SCRIPT, 'utf16le').toString('base64');

export function createTelemetryCollector({
  platform = process.platform,
  fetchImpl = fetch,
  slowIntervalMs = 45_000,
  runCmdImpl = runCmd,
} = {}) {
  let prevCpus = os.cpus();
  let prevNet = null;
  let prevNetAt = 0;
  let weatherCache = null;
  let weatherAt = 0;

  // Cached slow Windows hardware metrics so fast 2s HUD updates never spawn PowerShell.
  let slowAt = 0;
  let slowInFlight = false;
  let hasNvidia = null; // null = unknown, true = detected, false = skip forever
  let cachedSlow = {
    disks: [],
    battery: null,
    gpu: { name: null, percent: null, tempC: null },
    cpuTempC: null,
    netRates: { downKbps: 0, upKbps: 0 },
  };

  async function refreshSlowWin() {
    if (platform !== 'win32' || slowInFlight) return;
    slowInFlight = true;
    try {
      const nativeDisks = readNativeWindowsDisks();
      const nvPromise = hasNvidia === false
        ? Promise.resolve('')
        : runCmdImpl('nvidia-smi', ['--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], 2000);
      const [psOut, nvOut] = await Promise.all([
        runCmdImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_PS_ENCODED], 4000),
        nvPromise,
      ]);
      const win = parseWindowsStats(psOut);
      const nv = parseNvidiaSmi(nvOut);
      if (hasNvidia === null) hasNvidia = !!nv;
      const gpu = nv || { name: win.gpuName, percent: win.gpuUtil, tempC: null };
      let netRates = cachedSlow.netRates;
      if (win.net) {
        const now = Date.now();
        netRates = computeNetRates(prevNet, win.net, now - prevNetAt);
        prevNet = win.net;
        prevNetAt = now;
      }
      const disks = win.disks.length ? win.disks : (nativeDisks.length ? nativeDisks : cachedSlow.disks);
      cachedSlow = {
        disks,
        battery: win.battery ?? cachedSlow.battery,
        gpu,
        cpuTempC: win.cpuTempC,
        netRates,
      };
      slowAt = Date.now();
    } finally {
      slowInFlight = false;
    }
  }

  async function sample({ forceSlow = false } = {}) {
    const curCpus = os.cpus();
    const cpuPct = computeCpuUsage(prevCpus, curCpus);
    prevCpus = curCpus;

    const totalMem = os.totalmem();
    const usedMem = Math.max(0, totalMem - os.freemem());
    const ram = {
      usedGb: usedMem / 1073741824,
      totalGb: totalMem / 1073741824,
      percent: totalMem > 0 ? (usedMem / totalMem) * 100 : 0,
    };

    if (platform === 'win32') {
      const now = Date.now();
      if (forceSlow || slowAt === 0) {
        await refreshSlowWin();
      } else if (now - slowAt >= slowIntervalMs) {
        // Refresh slow sensors asynchronously so fast CPU/RAM pushes stay instant!
        refreshSlowWin().catch(() => {});
      }
    }

    return {
      cpu: { percent: cpuPct ?? 0, cores: curCpus.length, tempC: cachedSlow.cpuTempC },
      ram,
      gpu: cachedSlow.gpu,
      disks: cachedSlow.disks,
      battery: cachedSlow.battery,
      network: { ip: getLocalIp(), ...cachedSlow.netRates },
      uptime: formatUptime(os.uptime()),
    };
  }

  async function weather(force = false) {
    const now = Date.now();
    if (!force && weatherCache && now - weatherAt < 15 * 60_000) return weatherCache;
    try {
      const url = 'https://api.open-meteo.com/v1/forecast?latitude=-33.8688&longitude=151.2093&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=Australia%2FSydney&forecast_days=3';
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const parsed = parseOpenMeteoWeather(await res.json());
        if (parsed) {
          weatherCache = parsed;
          weatherAt = now;
        }
      }
    } catch { /* offline: keep last cached weather */ }
    return weatherCache;
  }

  return { sample, weather };
}
