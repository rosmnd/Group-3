// WebSocket endpoint: /ws?role=student  (telemetry)  |  /ws?role=staff&exam=ID  (live proctor feed)
const { WebSocketServer } = require('ws');
const hub = require('./hub');
const attempts = require('../services/attempts');
const monitor = require('../services/monitor');
const auth = require('../middleware/auth');
const { loadExam } = require('../middleware/access');

function parseCookies(h = '') {
  const out = {};
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function attach(server, { trustProxy }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') return socket.destroy();
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, req, url, trustProxy));
  });

  // Keepalive + dead-connection cleanup
  const iv = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25000);
  wss.on('close', () => clearInterval(iv));
  return wss;
}

async function onConnect(ws, req, url, trustProxy) {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  const cookies = parseCookies(req.headers.cookie);
  const ip = (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || req.socket.remoteAddress;
  const ua = req.headers['user-agent'];
  try {
    if (url.searchParams.get('role') === 'staff') {
      const { user } = await auth.loadStaff(cookies[auth.STAFF_COOKIE]);
      const exam = await loadExam(user, url.searchParams.get('exam'));
      hub.subscribe(exam.id, ws);
      hub.send(ws, { t: 'ready' });
      return;
    }
    const first = await auth.resolveStudent(cookies[auth.STUDENT_COOKIE], ip, ua);
    const attemptId = first.attempt.id;
    hub.registerStudent(attemptId, ws);
    hub.send(ws, { t: 'ready', remainingMs: attempts.remainingMs(first.attempt) });

    ws.on('message', async (raw) => {
      try {
        const m = JSON.parse(raw.toString());
        const { attempt } = await auth.resolveStudent(cookies[auth.STUDENT_COOKIE], ip, ua);
        if (m.t === 'event') {
          const result = await monitor.recordEvent(attempt, String(m.type), m.detail, ip);
          hub.send(ws, { t: 'ack', id: m.id, result, status: attempt.status, remainingMs: attempts.remainingMs(attempt) });
        } else if (m.t === 'hb') {
          await attempts.heartbeat(attempt, m.active);
          hub.send(ws, { t: 'hb', status: attempt.status, remainingMs: attempts.remainingMs(attempt), serverNow: Date.now() });
        }
      } catch (e) {
        hub.send(ws, { t: 'error', message: e.status ? e.message : 'bad message' });
        if (e.status === 401 || e.status === 403) ws.close(4003, 'session');
      }
    });
  } catch (e) {
    hub.send(ws, { t: 'error', message: e.status ? e.message : 'unauthorized' });
    ws.close(4003, 'unauthorized');
  }
}

module.exports = { attach };
