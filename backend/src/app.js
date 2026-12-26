import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { db } from './store.js';
import { signup, login, requireAuth, requireAdmin } from './auth.js';
import { BUCKETS, computeScorecard, computeMatchStats } from './cricket.js';
import { moderateChat, askMatchAI } from './ai.js';
import { broadcastToMatch } from './wsHub.js';
import { simulateNextBall } from './simulator.js';

// Sliding-window rate limiter: 5 messages per 10 seconds per user
const chatRateMap = new Map();
function checkChatRateLimit(userId) {
  const now = Date.now();
  const windowMs = 10_000;
  const timestamps = (chatRateMap.get(userId) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= 5) {
    return false;
  }
  timestamps.push(now);
  chatRateMap.set(userId, timestamps);
  return true;
}

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', store: db.isFirestore() ? 'firestore' : 'local' });
  });

  // Auth
  app.post('/api/auth/signup', async (req, res) => {
    try {
      const result = await signup(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const result = await login(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(err.status || 401).json({ error: err.message });
    }
  });

  // Matches
  app.get('/api/matches', async (_req, res) => {
    const matches = await db.getMatches();
    res.json({ matches });
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    const since = Number(req.query.since || 0);
    const balls = await db.getBallsSince(req.params.id, Number.isFinite(since) ? since : 0);
    res.json({ balls });
  });

  // Predictions
  app.post('/api/matches/:id/predictions', requireAuth, async (req, res) => {
    const { innings, over, bucket } = req.body || {};
    const matchId = req.params.id;
    if (!innings || !over || !BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: `innings, over, and bucket (${BUCKETS.join(', ')}) are required` });
    }

    const existing = await db.getPrediction(matchId, req.user.sub, Number(innings), Number(over));
    if (existing) {
      return res.status(409).json({ error: 'Prediction already submitted for this over' });
    }

    // Lock prediction if the over has already started
    const balls = await db.getBallsSince(matchId, 0);
    const scorecard = computeScorecard(balls, Number(innings));
    const overAlreadyStarted = balls.some(
      (b) => b.innings === Number(innings) && b.over >= Number(over)
    );
    if (overAlreadyStarted || Number(over) < scorecard.currentOver) {
      return res.status(409).json({ error: 'Over has already started; predictions are locked' });
    }

    const pred = {
      id: crypto.randomUUID(),
      matchId,
      userId: req.user.sub,
      userName: req.user.name,
      innings: Number(innings),
      over: Number(over),
      bucket,
      points: null,
      createdAt: new Date().toISOString(),
    };
    await db.savePrediction(pred);
    res.status(201).json({ prediction: pred });
  });

  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    const preds = await db.getPredictionsByMatch(req.params.id);
    const totals = new Map();
    for (const p of preds) {
      const entry = totals.get(p.userId) || { userId: p.userId, name: p.userName || 'Fan', points: 0, predictions: 0 };
      entry.points += p.points || 0;
      entry.predictions += 1;
      totals.set(p.userId, entry);
    }
    const leaderboard = Array.from(totals.values()).sort((a, b) => b.points - a.points);
    res.json({ leaderboard });
  });

  // Fan Chat
  app.get('/api/matches/:id/chat', async (req, res) => {
    const messages = await db.getChatMessages(req.params.id, 50);
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const text = (req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Message text is required' });
    }
    if (!checkChatRateLimit(req.user.sub)) {
      return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
    }

    const mod = await moderateChat(text);
    if (!mod.allowed) {
      return res.status(422).json({ error: mod.reason || 'Message blocked by moderation' });
    }

    const msg = {
      id: crypto.randomUUID(),
      matchId: req.params.id,
      userId: req.user.sub,
      userName: req.user.name,
      text,
      createdAt: new Date().toISOString(),
    };
    await db.addChatMessage(req.params.id, msg);
    broadcastToMatch(req.params.id, { type: 'chat', ...msg });
    res.status(201).json({ message: msg });
  });

  // Ask the Match AI
  app.post('/api/matches/:id/ask', async (req, res) => {
    const question = (req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }
    const match = (await db.getMatch(req.params.id)) || { id: req.params.id, teamA: 'Team A', teamB: 'Team B', status: 'live' };
    const balls = await db.getBallsSince(req.params.id, 0);
    const stats = computeMatchStats(balls);
    const answer = await askMatchAI(question, stats, match);
    res.json({ answer });
  });

  // Admin-only ball simulation trigger
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
    const ball = await simulateNextBall(req.params.id);
    res.status(201).json({ ball });
  });

  return app;
}
