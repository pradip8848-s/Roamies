// Tests for JARVIS sub-second fast-path commands, secret/OTP/card redaction, and free Windows SAPI TTS.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MEDIA_VK, matchFastCommand, redactSensitiveOutput } from '../jarvis_fastpath.mjs';
import { buildSapiEncodedCommand, cleanForSpeech, createWindowsSapiSpeaker } from '../jarvis_sapi.mjs';

// 1. Instant local commands (Sydney time/date, quick opens, media controls)
const tCmd = matchFastCommand('What time is it?', new Date('2026-12-01T00:00:00Z'));
assert.equal(tCmd.kind, 'reply');
assert.match(tCmd.reply, /Sydney/);

const dCmd = matchFastCommand("What's today's date?", new Date('2026-12-01T00:00:00Z'));
assert.equal(dCmd.kind, 'reply');
assert.match(dCmd.reply, /2026/);

const edgeCmd = matchFastCommand('Please open Microsoft Edge');
assert.equal(edgeCmd.kind, 'open');
assert.equal(edgeCmd.target, 'msedge');

const moodleCmd = matchFastCommand('Open Moodle');
assert.equal(moodleCmd.kind, 'open');
assert.equal(moodleCmd.target, 'https://moodle.koi.edu.au');

const volCmd = matchFastCommand('Volume up');
assert.equal(volCmd.kind, 'media');
assert.equal(MEDIA_VK[volCmd.action], 0xAF);

const wp1 = matchFastCommand('Jarvis, setup my workplace');
assert.equal(wp1.kind, 'workplace');
assert.equal(wp1.action, 'open');
assert.equal(wp1.monitor, null);

const wp2 = matchFastCommand('Setup my workplace on monitor 3');
assert.equal(wp2.kind, 'workplace');
assert.equal(wp2.action, 'open');
assert.equal(wp2.monitor, 2);

const wp3 = matchFastCommand('Move workplace to monitor 2');
assert.equal(wp3.kind, 'workplace');
assert.equal(wp3.action, 'move');
assert.equal(wp3.monitor, 1);

const wp4 = matchFastCommand('Close workplace HUD');
assert.equal(wp4.kind, 'workplace');
assert.equal(wp4.action, 'close');

// Complex questions must NOT be intercepted by fast-path
assert.equal(matchFastCommand('Open my ICT301 proposal and tell me what is missing'), null);
assert.equal(matchFastCommand('Did KOI send me anything important?'), null);

// 2. Sensitive output redaction (API keys, JWTs, OTPs, payment cards)
const dirty = 'Your OTP is 482910. Key nvapi-abcdefghijklmnopqrstuvwxyz123456 card 4532-1111-2222-3333.';
const clean = redactSensitiveOutput(dirty);
assert.ok(!clean.includes('482910'), 'OTP must be redacted');
assert.ok(!clean.includes('nvapi-'), 'NVIDIA key must be redacted');
assert.ok(!clean.includes('4532-1111'), 'Card number must be redacted');
assert.match(clean, /\[REDACTED_OTP\]/);
assert.match(clean, /\[REDACTED_KEY\]/);
assert.match(clean, /\[REDACTED_CARD\]/);

// 3. Free offline Windows SAPI command builder & lifecycle (mocked spawn)
assert.equal(cleanForSpeech('**Hello** [KOI](https://koi.edu.au) ```js\nx=1\n```'), 'Hello KOI code block omitted.');
const enc = buildSapiEncodedCommand('At your service, Pradip.');
const decodedPs = Buffer.from(enc, 'base64').toString('utf16le');
assert.match(decodedPs, /System\.Speech\.Synthesis\.SpeechSynthesizer/);
assert.ok(!decodedPs.includes('At your service'), 'text must be passed via base64, never interpolated raw');

let spawned = null;
const sapi = createWindowsSapiSpeaker({
  platform: 'win32',
  spawnImpl: (cmd, args) => {
    spawned = { cmd, args };
    const ee = new EventEmitter();
    ee.kill = () => ee.emit('exit');
    return ee;
  },
});
assert.equal(sapi.speak('Hello Pradip'), true);
assert.equal(spawned.cmd, 'powershell.exe');
assert.equal(sapi.isSpeaking(), true);
sapi.stop();
assert.equal(sapi.isSpeaking(), false);

console.log('jarvis fastpath & sapi tests: passed');
