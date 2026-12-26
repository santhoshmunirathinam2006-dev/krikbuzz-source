import { db } from './store.js';
import { broadcastToMatch } from './wsHub.js';
import { generateBallCommentary } from './ai.js';
import { scorePrediction } from './cricket.js';

const BATTERS = ['V. Kohli', 'R. Sharma', 'S. Gill', 'S. Yadav', 'H. Pandya', 'R. Pant', 'R. Jadeja'];
const BOWLERS = ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];
const OUTCOMES = [
  { runs: 0, extras: 0, wicket: false, isLegal: true },
  { runs: 1, extras: 0, wicket: false, isLegal: true },
  { runs: 1, extras: 0, wicket: false, isLegal: true },
  { runs: 2, extras: 0, wicket: false, isLegal: true },
  { runs: 4, extras: 0, wicket: false, isLegal: true },
  { runs: 6, extras: 0, wicket: false, isLegal: true },
  { runs: 0, extras: 1, extraType: 'wide', wicket: false, isLegal: false },
  { runs: 0, extras: 0, wicket: true, wicketType: 'caught', isLegal: true },
];

const matchState = new Map();

export async function ensureDemoMatch() {
  let match = await db.getMatch('demo');
  if (!match) {
    match = {
      id: 'demo',
      title: 'India vs Australia — Live T20',
      teamA: 'IND',
      teamB: 'AUS',
      status: 'live',
      currentInnings: 1,
      maxOvers: 5,
    };
    await db.saveMatch(match);
  }
  const existingBalls = await db.getBallsSince('demo', 0);
  const lastBall = existingBalls[existingBalls.length - 1];
  matchState.set('demo', {
    seq: lastBall ? lastBall.seq : 0,
    legalBallsInInnings: existingBalls.filter((b) => b.innings === (match.currentInnings || 1) && b.isLegal !== false).length,
    wicketsInInnings: existingBalls.filter((b) => b.innings === (match.currentInnings || 1) && b.wicket).length,
    innings: match.currentInnings || 1,
    batterIdx: 0,
    bowlerIdx: 0,
  });
  return match;
}

async function scoreCompletedOver(matchId, innings, completedOver) {
  const balls = await db.getBallsSince(matchId, 0);
  const overBalls = balls.filter((b) => b.innings === innings && b.over === completedOver);
  const overRuns = overBalls.reduce((sum, b) => sum + (b.runs || 0) + (b.extras || 0), 0);

  const preds = await db.getPredictionsByMatch(matchId);
  for (const p of preds) {
    if (p.innings === innings && p.over === completedOver && p.points === null) {
      p.points = scorePrediction(p.bucket, overRuns);
      p.actualRuns = overRuns;
      await db.savePrediction(p);
    }
  }
}

export async function simulateNextBall(matchId = 'demo') {
  let match = await db.getMatch(matchId);
  if (!match) {
    match = await ensureDemoMatch();
  }
  let state = matchState.get(matchId);
  if (!state) {
    const existingBalls = await db.getBallsSince(matchId, 0);
    const last = existingBalls[existingBalls.length - 1];
    state = {
      seq: last ? last.seq : 0,
      legalBallsInInnings: 0,
      wicketsInInnings: 0,
      innings: match.currentInnings || 1,
      batterIdx: 0,
      bowlerIdx: 0,
    };
    matchState.set(matchId, state);
  }

  const maxOvers = match.maxOvers || 5;
  // Loop forever for demo match when innings/match finishes
  if (state.legalBallsInInnings >= maxOvers * 6 || state.wicketsInInnings >= 10) {
    if (state.innings === 1) {
      state.innings = 2;
      state.legalBallsInInnings = 0;
      state.wicketsInInnings = 0;
      await db.saveMatch({ ...match, currentInnings: 2 });
    } else {
      // Reset demo match to loop forever
      await db.clearBalls(matchId);
      state.innings = 1;
      state.legalBallsInInnings = 0;
      state.wicketsInInnings = 0;
      await db.saveMatch({ ...match, currentInnings: 1 });
      broadcastToMatch(matchId, { type: 'match_reset', matchId });
    }
  }

  const pick = OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)];
  const over = Math.floor(state.legalBallsInInnings / 6) + 1;
  const ballInOver = (state.legalBallsInInnings % 6) + (pick.isLegal ? 1 : 0);

  state.seq += 1;
  if (pick.isLegal) state.legalBallsInInnings += 1;
  if (pick.wicket) {
    state.wicketsInInnings += 1;
    state.batterIdx = (state.batterIdx + 1) % BATTERS.length;
  }

  const ball = {
    seq: state.seq,
    matchId,
    innings: state.innings,
    over,
    ballInOver: ballInOver || 1,
    isLegal: pick.isLegal,
    runs: pick.runs,
    extras: pick.extras,
    extraType: pick.extraType || null,
    wicket: pick.wicket,
    wicketType: pick.wicketType || null,
    batsman: BATTERS[state.batterIdx % BATTERS.length],
    bowler: BOWLERS[(over - 1) % BOWLERS.length],
    commentary: null,
    createdAt: new Date().toISOString(),
  };

  await db.addBall(matchId, ball);
  broadcastToMatch(matchId, { type: 'ball', ...ball });

  // Score predictions if an over just completed
  if (pick.isLegal && state.legalBallsInInnings % 6 === 0) {
    scoreCompletedOver(matchId, state.innings, over).catch((e) =>
      console.error('[simulator] Over scoring error:', e.message)
    );
  }

  // Non-blocking AI commentary
  generateBallCommentary(ball)
    .then(async (commentary) => {
      await db.updateBallCommentary(matchId, ball.seq, commentary);
      broadcastToMatch(matchId, { type: 'commentary', matchId, seq: ball.seq, commentary });
    })
    .catch(() => {});

  return ball;
}

let simulatorTimer = null;
export function startDemoSimulator(intervalMs = 2800) {
  if (simulatorTimer) return;
  ensureDemoMatch().then(() => {
    simulatorTimer = setInterval(() => {
      simulateNextBall('demo').catch((err) => console.error('[simulator] Error:', err.message));
    }, intervalMs);
    console.log(`[simulator] Demo match simulator running every ${intervalMs}ms`);
  });
}

export function stopDemoSimulator() {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
