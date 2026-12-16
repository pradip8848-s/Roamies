// End-to-end tests for the Pradip JARVIS Microsoft Edge MV3 bridge, password firewall, AI tools, and fast-path voice commands.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { resolveToolSchema } from '@kenkaiiii/gg-ai';

import {
  createEdgeBrowserBridge,
  isAllowedExtensionOrigin,
  loadOrCreateBridgeToken,
  verifyBridgeToken,
} from '../jarvis_browser_bridge.mjs';
import { createEdgeBrowserTools } from '../jarvis_browser_tools.mjs';
import { matchFastCommand } from '../jarvis_fastpath.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(HERE, '../../../../extensions/jarvis-edge');

// Helper: encode a masked client-to-server RFC 6455 text frame.
function encodeMaskedClientFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const masked = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  let header;
  if (payload.length < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | payload.length;
  } else {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  }
  return Buffer.concat([header, mask, masked]);
}

// Helper: open a raw WebSocket handshake against 127.0.0.1:<port>.
function rawUpgrade({ port, token, origin }) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, '127.0.0.1', () => {
      const req = [
        `GET /?token=${encodeURIComponent(token)} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        `Origin: ${origin}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '', '',
      ].join('\r\n');
      sock.write(req);
    });
    let head = '';
    const onData = (chunk) => {
      head += chunk.toString('utf8');
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      sock.off('data', onData);
      const statusLine = head.slice(0, head.indexOf('\r\n'));
      const statusCode = Number(statusLine.split(' ')[1]);
      resolve({ statusCode, headers: head.slice(0, idx), sock });
    };
    sock.on('data', onData);
    sock.on('error', reject);
  });
}

let safety;
// 1. Validate extension manifest & shared password firewall (extensions/jarvis-edge/safety.js)
{
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3, 'MV3 manifest');
  assert.ok(manifest.permissions.includes('sidePanel') && manifest.permissions.includes('tabGroups') && manifest.permissions.includes('alarms'));
  assert.equal(manifest.background.service_worker, 'background.js');

  const sandbox = { globalThis: {}, URL };
  sandbox.self = sandbox.globalThis;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'safety.js'), 'utf8'), sandbox);
  safety = sandbox.globalThis.__jarvisEdgeSafety;
  assert.ok(safety, 'safety module exported');

  // Protected URLs & password managers
  assert.equal(safety.checkUrlAccess('edge://settings/passwords').allowed, false);
  assert.equal(safety.checkUrlAccess('chrome://extensions').allowed, false);
  assert.equal(safety.checkUrlAccess('https://vault.bitwarden.com/#/login').allowed, false);
  assert.equal(safety.checkUrlAccess('https://my.1password.com/signin').allowed, false);
  assert.equal(safety.checkUrlAccess('https://moodle.koi.edu.au/my/').mode, 'full');
  assert.equal(safety.checkUrlAccess('https://example.com', { 'example.com': 'readonly' }).mode, 'readonly');
  assert.equal(safety.checkUrlAccess('https://example.com', { 'example.com': 'block' }).allowed, false);

  // Hardcoded password/OTP/card field firewall
  assert.equal(safety.isProtectedField({ type: 'password' }), true);
  assert.equal(safety.isProtectedField({ type: 'text', autocomplete: 'current-password' }), true);
  assert.equal(safety.isProtectedField({ type: 'text', autocomplete: 'one-time-code' }), true);
  assert.equal(safety.isProtectedField({ type: 'text', autocomplete: 'cc-number' }), true);
  assert.equal(safety.isProtectedField({ type: 'text', name: 'user_password' }), true);
  assert.equal(safety.isProtectedField({ type: 'text', placeholder: 'Enter CVV code' }), true);
  assert.equal(safety.isProtectedField({ type: 'search', placeholder: 'Search YouTube' }), false);
  assert.equal(safety.isProtectedField({ type: 'email', name: 'email' }), false);

  // High-impact confirmation gate
  assert.equal(safety.isHighImpactAction('Pay Now', 'https://shop.example/cart'), true);
  assert.equal(safety.isHighImpactAction('Delete Account', 'https://app.example/settings'), true);
  assert.equal(safety.isHighImpactAction('Confirm', 'https://shop.example/checkout'), true);
  assert.equal(safety.isHighImpactAction('Search', 'https://google.com'), false);
}

// 2. Token persistence & origin guard unit tests
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-edge-tok-'));
  const t1 = loadOrCreateBridgeToken(tmp);
  const t2 = loadOrCreateBridgeToken(tmp);
  assert.equal(t1, t2, 'token persists across restarts');
  assert.equal(verifyBridgeToken(t1, t2), true);
  assert.equal(verifyBridgeToken(t1, 'wrong'), false);
  assert.equal(isAllowedExtensionOrigin('chrome-extension://abcdefghijklmnopabcdefghijklmnop'), true);
  assert.equal(isAllowedExtensionOrigin('https://evil.example.com'), false);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 3. Real loopback WebSocket bridge: auth rejection, RPC round-trip (including >126B payload), pause, prompt forwarding
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-edge-ws-'));
  const prompts = [];
  const statuses = [];
  const bridge = createEdgeBrowserBridge({
    dataDir: tmp,
    port: 0,
    heartbeatMs: 0,
    onStatus: (s) => statuses.push(s),
    onPrompt: (text, meta) => prompts.push({ text, meta }),
  });
  const { port, token } = await bridge.start();
  const extOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

  // Reject web origin
  const badOrigin = await rawUpgrade({ port, token, origin: 'https://evil.example' });
  assert.equal(badOrigin.statusCode, 403, 'rejects non-extension web origin');
  badOrigin.sock.destroy();

  // Reject wrong token
  const badToken = await rawUpgrade({ port, token: '0'.repeat(48), origin: extOrigin });
  assert.equal(badToken.statusCode, 401, 'rejects wrong token');
  badToken.sock.destroy();

  // Valid extension connects
  const ok = await rawUpgrade({ port, token, origin: extOrigin });
  assert.equal(ok.statusCode, 101, 'accepts valid extension + token');

  // Read unmasked server frames and respond to rpc_req
  let rxBuf = Buffer.alloc(0);
  let welcomed = false;
  ok.sock.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    while (rxBuf.length >= 2) {
      let len = rxBuf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (rxBuf.length < 4) return; len = rxBuf.readUInt16BE(2); off = 4; }
      if (rxBuf.length < off + len) return;
      const msg = JSON.parse(rxBuf.subarray(off, off + len).toString('utf8'));
      rxBuf = rxBuf.subarray(off + len);
      if (msg.type === 'welcome') welcomed = true;
      if (msg.type === 'rpc_req') {
        if (msg.method === 'read_page') {
          const payload = {
            tabId: 7,
            title: 'KOI Moodle',
            text: `Verification code: 482910 and secret sk-123456789012345678901234 ${'x'.repeat(200)}`,
            elements: [{ ref: 1, tag: 'input', type: 'password', label: '[PROTECTED_PASSWORD_FIELD]', protected: true }],
          };
          ok.sock.write(encodeMaskedClientFrame(JSON.stringify({ type: 'rpc_res', id: msg.id, ok: true, result: payload })));
        } else if (msg.method === 'act') {
          if (!msg.params.confirmed && msg.params.ref === 99) {
            ok.sock.write(encodeMaskedClientFrame(JSON.stringify({
              type: 'rpc_res', id: msg.id, ok: true,
              result: { ok: false, needsConfirmation: true, label: 'Pay Now', url: 'https://shop.example/checkout' },
            })));
          } else {
            ok.sock.write(encodeMaskedClientFrame(JSON.stringify({
              type: 'rpc_res', id: msg.id, ok: true,
              result: { ok: true, clicked: 'Pay Now', confirmed: !!msg.params.confirmed },
            })));
          }
        }
      }
    }
  });

  // Extension sends hello + prompt
  ok.sock.write(encodeMaskedClientFrame(JSON.stringify({
    type: 'hello', version: '1.0.0', paused: false, tabCount: 5,
    activeTab: { id: 7, title: 'KOI Moodle', url: 'https://moodle.koi.edu.au' },
  })));
  ok.sock.write(encodeMaskedClientFrame(JSON.stringify({ type: 'user_prompt', text: 'Summarize this Moodle page' })));
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(welcomed, true, 'bridge replies with welcome');
  assert.equal(bridge.status().connected, true);
  assert.equal(bridge.status().tabCount, 5);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].text, 'Summarize this Moodle page');

  // Health endpoint never leaks token
  const healthBody = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/health`, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
  assert.ok(!healthBody.includes(token), '/health does not expose pairing token');
  assert.equal(JSON.parse(healthBody).connected, true);

  // Test AI tool schemas + OTP/key scrubbing + confirmation gate
  let confirmAnswer = 'no';
  const tools = createEdgeBrowserTools({
    edgeBridge: bridge,
    ask: async () => confirmAnswer,
    isYes: (a) => /^y(es)?$/i.test(String(a || '')),
  });
  assert.equal(tools.length, 8);
  for (const t of tools) {
    const schema = JSON.stringify(resolveToolSchema(t));
    assert.ok(!/"format"\s*:\s*"/.test(schema), `${t.name} has no string format rejected by strict providers`);
    assert.ok(!/"(oneOf|anyOf|allOf)"/.test(schema), `${t.name} uses a flat provider-safe schema`);
  }

  // Dual-side Sacred Rule 4 AU banking & gov portal blocks
  const manageTool = tools.find((t) => t.name === 'edge_manage_tabs');
  const workflowTool = tools.find((t) => t.name === 'edge_workflow');
  for (const blockedUrl of ['https://www.commbank.com.au/', 'https://www.netbank.com.au/', 'https://www.anz.com/personal/', 'https://www.westpac.com.au/', 'https://www.nab.com.au/', 'https://my.gov.au/']) {
    const mRes = JSON.parse(await manageTool.execute({ op: 'open', url: blockedUrl }));
    assert.equal(mRes.blocked, true, `sidecar manage_tabs must block ${blockedUrl}`);
    const wRes = JSON.parse(await workflowTool.execute({ steps: [{ op: 'navigate', url: blockedUrl }] }));
    assert.equal(wRes.blocked, true, `sidecar edge_workflow must block ${blockedUrl}`);
    const eRes = safety.checkUrlAccess(blockedUrl);
    assert.equal(eRes.allowed, false, `extension safety.js must block ${blockedUrl}`);
  }

  const readTool = tools.find((t) => t.name === 'edge_read_page');
  const pageJson = JSON.parse(await readTool.execute({}));
  assert.ok(pageJson.text.includes('[REDACTED_OTP]'), 'OTP redacted from read_page');
  assert.ok(pageJson.text.includes('[REDACTED_KEY]'), 'API key redacted from read_page');
  assert.ok(!pageJson.text.includes('482910'));

  const actTool = tools.find((t) => t.name === 'edge_act');
  confirmAnswer = 'no';
  const denied = JSON.parse(await actTool.execute({ action: 'click', ref: 99 }));
  assert.equal(denied.cancelled, true, 'high-impact click cancelled when user declines');

  confirmAnswer = 'yes';
  const approved = JSON.parse(await actTool.execute({ action: 'click', ref: 99 }));
  assert.equal(approved.ok, true);
  assert.equal(approved.confirmed, true, 'high-impact click proceeds after confirmation');

  // Pause blocks RPCs
  ok.sock.write(encodeMaskedClientFrame(JSON.stringify({ type: 'status', paused: true, tabCount: 5 })));
  for (let i = 0; i < 40 && !bridge.status().paused; i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(bridge.status().paused, true, 'bridge received paused status');
  await assert.rejects(bridge.call('list_tabs', {}, { timeoutMs: 2000 }), /paused/i);

  ok.sock.destroy();
  await bridge.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 4. Fast-path Edge voice commands (without breaking existing OS media commands)
{
  assert.deepEqual(matchFastCommand('Jarvis, new tab')?.params, { op: 'open' });
  assert.deepEqual(matchFastCommand('close this tab')?.params, { op: 'close' });
  assert.deepEqual(matchFastCommand('reopen closed tab')?.params, { op: 'reopen_closed' });
  assert.deepEqual(matchFastCommand('switch to YouTube tab')?.params, { op: 'switch', query: 'youtube' });
  assert.deepEqual(matchFastCommand('group my tabs')?.params, { op: 'group' });
  assert.deepEqual(matchFastCommand('scroll down')?.params, { action: 'scroll', direction: 'down' });
  assert.deepEqual(matchFastCommand('pause video')?.params, { command: 'pause' });
  assert.deepEqual(matchFastCommand('speed 1.5x')?.params, { command: 'set_speed', speed: 1.5 });
  assert.deepEqual(matchFastCommand('normal speed')?.params, { command: 'set_speed', speed: 1 });
  // Ensure existing OS media commands still route to OS media keys
  assert.equal(matchFastCommand('pause music')?.kind, 'media');
  assert.equal(matchFastCommand('play music')?.kind, 'media');
}

console.log('jarvis edge browser bridge ok');
