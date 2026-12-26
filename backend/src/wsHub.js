import { WebSocketServer } from 'ws';
import { db } from './store.js';

// Map<matchId, Set<WebSocket>>
const rooms = new Map();

export function attachWebSocketHub(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, url);
    });
  });

  wss.on('connection', async (ws, _req, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const sinceSeq = sinceParam !== null ? Number(sinceParam) : 0;

    // Buffer live messages arriving while we replay missed balls from DB
    let replaying = true;
    const liveBuffer = [];
    let lastSentSeq = Number.isFinite(sinceSeq) ? sinceSeq : 0;

    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    const room = rooms.get(matchId);
    ws._krikbuzzBuffer = (msg) => {
      if (replaying) {
        liveBuffer.push(msg);
      } else if (ws.readyState === 1) {
        if (msg.type === 'ball' && msg.seq <= lastSentSeq) return;
        if (msg.type === 'ball') lastSentSeq = msg.seq;
        ws.send(JSON.stringify(msg));
      }
    };
    room.add(ws);

    try {
      const missedBalls = await db.getBallsSince(matchId, lastSentSeq);
      for (const ball of missedBalls) {
        if (ws.readyState !== 1) break;
        ws.send(JSON.stringify({ type: 'ball', ...ball }));
        if (ball.seq > lastSentSeq) lastSentSeq = ball.seq;
      }

      replaying = false;
      for (const msg of liveBuffer) {
        if (ws.readyState !== 1) break;
        if (msg.type === 'ball' && msg.seq <= lastSentSeq) continue;
        if (msg.type === 'ball') lastSentSeq = msg.seq;
        ws.send(JSON.stringify(msg));
      }
      liveBuffer.length = 0;
    } catch (err) {
      console.error('[wsHub] Replay error:', err.message);
      replaying = false;
    }

    ws.on('close', () => {
      room.delete(ws);
      if (room.size === 0) rooms.delete(matchId);
    });
  });

  return wss;
}

export function broadcastToMatch(matchId, payload) {
  const room = rooms.get(matchId);
  if (!room) return;
  for (const ws of room) {
    if (ws._krikbuzzBuffer) {
      ws._krikbuzzBuffer(payload);
    }
  }
}

export function getConnectedCount(matchId) {
  return rooms.get(matchId)?.size || 0;
}
