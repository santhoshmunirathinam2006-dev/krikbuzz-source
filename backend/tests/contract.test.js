import http from 'node:http';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { db } from '../src/store.js';
import { createApp } from '../src/app.js';
import { attachWebSocketHub } from '../src/wsHub.js';
import { computeScorecard, scorePrediction } from '../src/cricket.js';

let server;
let baseUrl;
let wsUrl;

beforeAll(async () => {
  db.init();
  await db.saveMatch({
    id: 'test-match',
    title: 'IND vs AUS Test',
    teamA: 'IND',
    teamB: 'AUS',
    status: 'live',
    currentInnings: 1,
    maxOvers: 5,
  });
  await db.clearBalls('test-match');

  const app = createApp();
  server = http.createServer(app);
  attachWebSocketHub(server);

  await new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      wsUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('Cricket math unit tests', () => {
  it('computes legal overs, runs, wickets, and runRate accurately', () => {
    const balls = [
      { innings: 1, runs: 4, extras: 0, isLegal: true, wicket: false },
      { innings: 1, runs: 0, extras: 1, isLegal: false, wicket: false }, // wide
      { innings: 1, runs: 6, extras: 0, isLegal: true, wicket: false },
      { innings: 1, runs: 0, extras: 0, isLegal: true, wicket: true },
    ];
    const sc = computeScorecard(balls, 1);
    expect(sc.runs).toBe(11);
    expect(sc.wickets).toBe(1);
    expect(sc.legalBalls).toBe(3);
    expect(sc.overs).toBe('0.3');
    expect(sc.runRate).toBe(22);
  });

  it('scores predictions: 10 for exact, 3 for adjacent, 0 otherwise', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('6-10', 4)).toBe(3);
    expect(scorePrediction('11+', 4)).toBe(0);
    expect(scorePrediction('11+', 15)).toBe(10);
  });
});

describe('API & WebSocket contract tests', () => {
  let fanToken;
  let adminToken;

  it('GET /api/health returns ok', async () => {
    const res = await request(baseUrl).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('POST /api/auth/signup and login work with roles', async () => {
    const email = `fan-${Date.now()}@test.com`;
    const signupRes = await request(baseUrl)
      .post('/api/auth/signup')
      .send({ email, password: 'password123', name: 'Test Fan' });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.token).toBeTruthy();
    expect(signupRes.body.user.role).toBe('fan');
    fanToken = signupRes.body.token;

    const loginRes = await request(baseUrl)
      .post('/api/auth/login')
      .send({ email, password: 'password123' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();

    const adminEmail = `admin-${Date.now()}@test.com`;
    const adminRes = await request(baseUrl)
      .post('/api/auth/signup')
      .send({ email: adminEmail, password: 'password123', name: 'Admin', role: 'admin' });
    expect(adminRes.status).toBe(201);
    adminToken = adminRes.body.token;
  });

  it('POST /api/matches/:id/simulate is admin-only', async () => {
    const fanRes = await request(baseUrl)
      .post('/api/matches/test-match/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanRes.status).toBe(403);

    const adminRes = await request(baseUrl)
      .post('/api/matches/test-match/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(201);
    expect(adminRes.body.ball.seq).toBe(1);
  });

  it('GET /api/matches/:id/balls?since=0 returns balls after seq', async () => {
    const res = await request(baseUrl).get('/api/matches/test-match/balls?since=0');
    expect(res.status).toBe(200);
    expect(res.body.balls.length).toBeGreaterThanOrEqual(1);
    expect(res.body.balls[0].seq).toBe(1);
  });

  it('WebSocket /ws replays missed balls and receives live balls', async () => {
    const received = [];
    const ws = new WebSocket(`${wsUrl}/ws?matchId=test-match&since=0`);

    await new Promise((resolve) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball') received.push(msg);
        if (received.length >= 1) resolve();
      });
    });

    expect(received[0].seq).toBe(1);

    // Trigger another ball and verify live delivery
    await request(baseUrl)
      .post('/api/matches/test-match/simulate')
      .set('Authorization', `Bearer ${adminToken}`);

    await new Promise((resolve) => {
      if (received.length >= 2) return resolve();
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball' && msg.seq === 2) resolve();
      });
    });

    expect(received.some((b) => b.seq === 2)).toBe(true);
    ws.close();
  });

  it('Predictions prevent double submission and lock started overs', async () => {
    const res1 = await request(baseUrl)
      .post('/api/matches/test-match/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(res1.status).toBe(201);

    const resDup = await request(baseUrl)
      .post('/api/matches/test-match/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(resDup.status).toBe(409);

    // Over 1 already started
    const resLocked = await request(baseUrl)
      .post('/api/matches/test-match/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(resLocked.status).toBe(409);
  });

  it('Fan chat enforces AI moderation (422) and rate limit (429)', async () => {
    const badRes = await request(baseUrl)
      .post('/api/matches/test-match/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'you are an idiot' });
    expect(badRes.status).toBe(422);

    for (let i = 0; i < 4; i++) {
      const okRes = await request(baseUrl)
        .post('/api/matches/test-match/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Go India! #${i}` });
      expect(okRes.status).toBe(201);
    }

    const rateRes = await request(baseUrl)
      .post('/api/matches/test-match/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '6th message' });
    expect(rateRes.status).toBe(429);
  });

  it('POST /api/matches/:id/ask returns grounded answer', async () => {
    const res = await request(baseUrl)
      .post('/api/matches/test-match/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(res.status).toBe(200);
    expect(typeof res.body.answer).toBe('string');
    expect(res.body.answer.length).toBeGreaterThan(0);
  });
});
