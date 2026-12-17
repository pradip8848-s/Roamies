// Pradip JARVIS — Zero-dependency authenticated localhost WebSocket bridge for Microsoft Edge (MV3).
// Binds strictly to 127.0.0.1, validates chrome-extension:// origin + timing-safe per-machine token,
// handles RFC 6455 framing (small/medium/large payloads, fragmented frames, ping/pong), and exposes
// a clean Promise-based RPC interface for sidekick.mjs & jarvis_browser_tools.mjs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export const DEFAULT_BRIDGE_PORT = 47321;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 16 * 1024 * 1024; // 16 MB (allows PNG screenshots while bounding memory)

/** Load or generate a persistent 256-bit hex pairing token in dataDir. */
export function loadOrCreateBridgeToken(dataDir) {
  const tokenPath = path.join(dataDir, 'jarvis-edge-token');
  try {
    const existing = fs.readFileSync(tokenPath, 'utf8').trim();
    if (/^[a-f0-9]{32,128}$/i.test(existing)) return existing;
  } catch {}
  const token = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  } catch {}
  return token;
}

/** Timing-safe equality check for pairing tokens. */
export function verifyBridgeToken(expected, candidate) {
  if (typeof expected !== 'string' || typeof candidate !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Allowed browser extension origins (blocks regular web pages from touching the bridge). */
export function isAllowedExtensionOrigin(origin, { allowTestOrigin = false } = {}) {
  if (typeof origin !== 'string' || !origin) return false;
  if (/^(?:chrome-extension|extension):\/\/[a-z0-9]{16,64}$/i.test(origin)) return true;
  if (allowTestOrigin && origin === 'jarvis-test://local') return true;
  return false;
}

/** Encode an unmasked server-to-client RFC 6455 WebSocket frame. */
export function encodeWsFrame(payloadBuf, opcode = 0x1) {
  const data = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

/**
 * Incremental RFC 6455 frame parser for incoming client frames (supports masking and fragmentation).
 */
export function createWsFrameParser(onFrame, onError) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];
  let fragTotal = 0;

  return function push(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME_BYTES)) {
          onError?.(new Error('WebSocket frame exceeds max size'));
          buf = Buffer.alloc(0);
          return;
        }
        len = Number(big);
        offset = 10;
      }

      if (len > MAX_FRAME_BYTES) {
        onError?.(new Error('WebSocket frame exceeds max size'));
        buf = Buffer.alloc(0);
        return;
      }

      const maskBytes = masked ? 4 : 0;
      const totalNeeded = offset + maskBytes + len;
      if (buf.length < totalNeeded) return;

      let payload;
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        const raw = buf.subarray(offset + 4, totalNeeded);
        payload = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) payload[i] = raw[i] ^ mask[i & 3];
      } else {
        payload = Buffer.from(buf.subarray(offset, totalNeeded));
      }
      buf = buf.subarray(totalNeeded);

      // Control frames (close, ping, pong) may appear mid-fragment and are never fragmented.
      if (opcode >= 0x8) {
        onFrame({ opcode, payload });
        continue;
      }

      if (opcode !== 0x0) {
        fragOpcode = opcode;
        fragChunks = [payload];
        fragTotal = payload.length;
      } else if (fragOpcode) {
        fragChunks.push(payload);
        fragTotal += payload.length;
        if (fragTotal > MAX_FRAME_BYTES) {
          onError?.(new Error('Fragmented WebSocket message exceeds max size'));
          fragOpcode = 0;
          fragChunks = [];
          fragTotal = 0;
          return;
        }
      }

      if (fin && fragOpcode) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks);
        const op = fragOpcode;
        fragOpcode = 0;
        fragChunks = [];
        fragTotal = 0;
        onFrame({ opcode: op, payload: full });
      }
    }
  };
}

/**
 * Create and start the Pradip JARVIS Microsoft Edge loopback bridge.
 */
export function createEdgeBrowserBridge({
  dataDir,
  token: explicitToken = null,
  port = DEFAULT_BRIDGE_PORT,
  host = '127.0.0.1',
  allowTestOrigin = false,
  heartbeatMs = 20_000,
  onStatus = () => {},
  onPrompt = () => {},
  onLog = () => {},
} = {}) {
  const token = explicitToken || (dataDir ? loadOrCreateBridgeToken(dataDir) : crypto.randomBytes(32).toString('hex'));

  let server = null;
  let actualPort = port;
  let clientSocket = null;
  let heartbeatTimer = null;
  let missedPongs = 0;
  let reqSeq = 1;
  const pending = new Map(); // id -> { resolve, reject, timer }

  const state = {
    connected: false,
    paused: false,
    extensionId: null,
    extensionVersion: null,
    tabCount: 0,
    activeTab: null,
    lastSeenAt: 0,
    recentActions: [],
  };

  function emitStatus() {
    try { onStatus(status()); } catch {}
  }

  function status() {
    return {
      connected: state.connected,
      paused: state.paused,
      port: actualPort,
      extensionId: state.extensionId,
      extensionVersion: state.extensionVersion,
      tabCount: state.tabCount,
      activeTab: state.activeTab,
      lastSeenAt: state.lastSeenAt,
    };
  }

  function sendJson(obj) {
    if (!clientSocket || clientSocket.destroyed) return false;
    try {
      clientSocket.write(encodeWsFrame(JSON.stringify(obj), 0x1));
      return true;
    } catch {
      return false;
    }
  }

  function rejectAllPending(reason) {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  }

  function detachClient(sock, reason = 'Edge extension disconnected') {
    if (clientSocket !== sock) return;
    clientSocket = null;
    missedPongs = 0;
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    state.connected = false;
    state.paused = false;
    rejectAllPending(reason);
    emitStatus();
  }

  function handleMessage(rawText) {
    let msg;
    try { msg = JSON.parse(rawText); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    state.lastSeenAt = Date.now();
    missedPongs = 0;

    if (msg.type === 'pong') return;
    if (msg.type === 'ping') {
      sendJson({ type: 'pong', t: Date.now() });
      return;
    }

    if (msg.type === 'hello' || msg.type === 'status') {
      if (typeof msg.version === 'string') state.extensionVersion = msg.version;
      if (typeof msg.paused === 'boolean') state.paused = msg.paused;
      if (Number.isInteger(msg.tabCount)) state.tabCount = msg.tabCount;
      if (msg.activeTab !== undefined) state.activeTab = msg.activeTab;
      emitStatus();
      if (msg.type === 'hello') {
        sendJson({ type: 'welcome', server: 'pradip-jarvis-sidecar', version: '1.0.0' });
      }
      return;
    }

    if (msg.type === 'rpc_res' && msg.id != null) {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error || 'Edge extension command failed'));
      return;
    }

    if (msg.type === 'user_prompt' && typeof msg.text === 'string' && msg.text.trim()) {
      try { onPrompt(msg.text.trim(), { activeTab: msg.activeTab ?? state.activeTab }); } catch {}
      return;
    }

    if (msg.type === 'action_log' && msg.entry) {
      state.recentActions = [msg.entry, ...state.recentActions].slice(0, 40);
      try { onLog(msg.entry); } catch {}
    }
  }

  function handleUpgrade(req, socket, head) {
    const origin = String(req.headers.origin || '');
    const reqUrl = new URL(req.url || '/', `http://${host}:${actualPort}`);
    const suppliedToken = reqUrl.searchParams.get('token') || String(req.headers['x-jarvis-token'] || '');
    const wsKey = req.headers['sec-websocket-key'];

    if (!isAllowedExtensionOrigin(origin, { allowTestOrigin })) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!verifyBridgeToken(token, suppliedToken)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (typeof wsKey !== 'string' || !wsKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(wsKey + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    // Replace any stale previous socket cleanly (e.g. MV3 Service Worker restarted).
    if (clientSocket && clientSocket !== socket) {
      const old = clientSocket;
      detachClient(old, 'Edge extension reconnected');
      try { old.write(encodeWsFrame(Buffer.alloc(0), 0x8)); old.destroy(); } catch {}
    }

    clientSocket = socket;
    state.connected = true;
    state.extensionId = origin.replace(/^(?:chrome-extension|extension):\/\//i, '');
    state.lastSeenAt = Date.now();
    emitStatus();

    const parse = createWsFrameParser(
      ({ opcode, payload }) => {
        if (opcode === 0x1) {
          handleMessage(payload.toString('utf8'));
        } else if (opcode === 0x9) {
          // Ping -> Pong
          try { socket.write(encodeWsFrame(payload, 0xA)); } catch {}
        } else if (opcode === 0xA) {
          state.lastSeenAt = Date.now();
        } else if (opcode === 0x8) {
          try { socket.write(encodeWsFrame(Buffer.alloc(0), 0x8)); } catch {}
          socket.end();
          detachClient(socket);
        }
      },
      () => {
        try { socket.destroy(); } catch {}
        detachClient(socket, 'Edge bridge protocol error');
      },
    );

    socket.on('data', parse);
    socket.on('close', () => detachClient(socket));
    socket.on('error', () => detachClient(socket));
    if (head?.length) parse(head);

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (heartbeatMs > 0) {
      missedPongs = 0;
      heartbeatTimer = setInterval(() => {
        if (!clientSocket || clientSocket.destroyed) return;
        missedPongs += 1;
        if (missedPongs > 2) {
          const dead = clientSocket;
          detachClient(dead, 'Edge extension heartbeat timeout');
          try { dead.destroy(); } catch {}
          return;
        }
        sendJson({ type: 'ping', t: Date.now() });
      }, heartbeatMs);
      heartbeatTimer.unref?.();
    }
  }

  function start() {
    if (server) return Promise.resolve({ port: actualPort, token });
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) => {
        if (req.url === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, service: 'jarvis-edge-bridge', connected: state.connected, tabCount: state.tabCount }));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });
      s.on('upgrade', handleUpgrade);
      s.on('error', (err) => {
        if (!server) reject(err);
      });
      s.listen(port, host, () => {
        server = s;
        const addr = s.address();
        actualPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve({ port: actualPort, token });
      });
    });
  }

  /** Execute an RPC method on the connected Microsoft Edge extension. */
  function call(method, params = {}, { timeoutMs = 12_000 } = {}) {
    if (!state.connected || !clientSocket || clientSocket.destroyed) {
      return Promise.reject(new Error('Microsoft Edge extension is not connected. Open Edge and ensure the Pradip JARVIS extension is paired and enabled.'));
    }
    if (state.paused && method !== 'get_status' && method !== 'toggle_pause') {
      return Promise.reject(new Error('JARVIS Edge control is currently paused in the Edge sidebar. Resume it to continue.'));
    }
    const id = reqSeq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Edge extension timed out on "${method}" after ${timeoutMs}ms.`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      if (!sendJson({ type: 'rpc_req', id, method, params })) {
        clearTimeout(timer);
        pending.delete(id);
        reject(new Error('Failed to send command to Microsoft Edge extension.'));
      }
    });
  }

  /** Notify the Edge Side Panel of a reply or status message from JARVIS. */
  function notify(text, kind = 'reply') {
    sendJson({ type: 'jarvis_note', kind, text: String(text || ''), at: Date.now() });
  }

  function close() {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (clientSocket) {
      const s = clientSocket;
      detachClient(s, 'JARVIS shutting down');
      try { s.destroy(); } catch {}
    }
    if (server) {
      const srv = server;
      server = null;
      return new Promise((resolve) => srv.close(() => resolve()));
    }
    return Promise.resolve();
  }

  return {
    get token() { return token; },
    get port() { return actualPort; },
    start,
    call,
    notify,
    status,
    close,
  };
}
