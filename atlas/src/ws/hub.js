// In-process pub/sub between services and WebSocket connections.
// (Single instance. For multi-instance deployments, replace with Redis/Postgres LISTEN-NOTIFY.)
const rooms = new Map();     // examId -> Set<ws> (professors)
const studentSockets = new Map(); // attemptId -> ws

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

module.exports = {
  subscribe(examId, ws) {
    if (!rooms.has(examId)) rooms.set(examId, new Set());
    rooms.get(examId).add(ws);
    ws.on('close', () => rooms.get(examId)?.delete(ws));
  },
  broadcast(examId, msg) {
    for (const ws of rooms.get(Number(examId)) || []) send(ws, msg);
  },
  registerStudent(attemptId, ws) {
    const old = studentSockets.get(attemptId);
    if (old && old !== ws) { send(old, { t: 'replaced' }); old.close(4001, 'replaced'); }
    studentSockets.set(attemptId, ws);
    ws.on('close', () => { if (studentSockets.get(attemptId) === ws) studentSockets.delete(attemptId); });
  },
  toAttempt(attemptId, msg) {
    const ws = studentSockets.get(attemptId);
    if (ws) send(ws, msg);
  },
  send,
};
