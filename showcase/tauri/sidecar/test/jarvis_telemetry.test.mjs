// Unit tests for JARVIS real Windows hardware telemetry & Sydney weather parsers.
import assert from 'node:assert/strict';
import {
  computeCpuUsage,
  computeNetRates,
  formatUptime,
  parseNvidiaSmi,
  parseOpenMeteoWeather,
  parseWindowsStats,
} from '../jarvis_telemetry.mjs';

// 1. CPU delta calculation
const c0 = [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }];
const c1 = [{ times: { user: 150, nice: 0, sys: 75, idle: 1025, irq: 0 } }];
// totalDiff = 250, idleDiff = 175 => busy = 75/250 = 30%
assert.equal(Math.round(computeCpuUsage(c0, c1)), 30);

// 2. Network rate calculation
const rates = computeNetRates({ rxBytes: 10240, txBytes: 2048 }, { rxBytes: 112640, txBytes: 22528 }, 2000);
assert.equal(Math.round(rates.downKbps), 50);
assert.equal(Math.round(rates.upKbps), 10);

// 3. NVIDIA nvidia-smi CSV parser
const nv = parseNvidiaSmi('NVIDIA GeForce RTX 4060 Laptop GPU, 42, 61, 2410, 8188\n');
assert.equal(nv.name, 'NVIDIA GeForce RTX 4060 Laptop GPU');
assert.equal(nv.percent, 42);
assert.equal(nv.tempC, 61);
assert.equal(nv.vramUsedMb, 2410);
assert.equal(nv.vramTotalMb, 8188);
assert.equal(parseNvidiaSmi(''), null);

// 4. Windows PowerShell JSON stats parser (multi-disk, battery, ACPI temp, AMD/Intel GPU fallback)
const win = parseWindowsStats(JSON.stringify({
  disks: [
    { DeviceID: 'C:', Size: 500 * 1073741824, FreeSpace: 200 * 1073741824 },
    { DeviceID: 'D:', Size: 1000 * 1073741824, FreeSpace: 750 * 1073741824 },
  ],
  battery: { EstimatedChargeRemaining: 96, BatteryStatus: 2 },
  net: { rx: 900000, tx: 300000 },
  gpuName: 'Intel Iris Xe Graphics',
  gpuUtil: 18.4,
  tempK: 3282, // 55.05°C
}));
assert.equal(win.disks.length, 2);
assert.equal(win.disks[0].drive, 'C:');
assert.equal(Math.round(win.disks[0].percent), 60);
assert.equal(win.battery.percent, 96);
assert.equal(win.battery.charging, true);
assert.equal(win.gpuUtil, 18.4);
assert.equal(Math.round(win.cpuTempC), 55);
assert.deepEqual(parseWindowsStats('not json').disks, []);

// 5. Open-Meteo Sydney weather parser
const w = parseOpenMeteoWeather({
  current: { temperature_2m: 24.6, relative_humidity_2m: 62, weather_code: 2, wind_speed_10m: 14.2 },
  daily: {
    time: ['2026-12-01', '2026-12-02', '2026-12-03'],
    temperature_2m_max: [26, 27, 23],
    temperature_2m_min: [18, 19, 16],
  },
});
assert.equal(w.city, 'Sydney');
assert.equal(w.tempC, 24.6);
assert.equal(w.condition, 'Partly Cloudy');
assert.equal(w.forecast.length, 3);

// 6. Uptime formatting
assert.equal(formatUptime(90061), '1d 1h 1m');
assert.equal(formatUptime(3660), '1h 1m');

console.log('jarvis telemetry tests: passed');
