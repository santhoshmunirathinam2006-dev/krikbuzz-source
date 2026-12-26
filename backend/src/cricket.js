export const BUCKETS = ['0-5', '6-10', '11+'];

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predictedBucket === actualBucket) return 10;
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx !== -1 && actualIdx !== -1 && Math.abs(predIdx - actualIdx) === 1) {
    return 3;
  }
  return 0;
}

export function computeScorecard(balls, innings = null) {
  const filtered = innings ? balls.filter((b) => b.innings === innings) : balls;
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const b of filtered) {
    runs += (b.runs || 0) + (b.extras || 0);
    if (b.wicket) wickets += 1;
    if (b.isLegal !== false) legalBalls += 1;
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  const overs = `${completedOvers}.${ballsInCurrentOver}`;
  const oversFloat = legalBalls / 6;
  const runRate = oversFloat > 0 ? Number((runs / oversFloat).toFixed(2)) : 0;

  return {
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    completedOvers,
    currentOver: completedOvers + 1,
  };
}

export function computeMatchStats(balls) {
  const innings1 = computeScorecard(balls, 1);
  const innings2 = computeScorecard(balls, 2);

  const batters = {};
  const bowlers = {};
  const overRuns = {};

  for (const b of balls) {
    const bat = b.batsman || 'Unknown';
    if (!batters[bat]) batters[bat] = { name: bat, runs: 0, balls: 0, fours: 0, sixes: 0 };
    batters[bat].runs += b.runs || 0;
    if (b.isLegal !== false) batters[bat].balls += 1;
    if (b.runs === 4) batters[bat].fours += 1;
    if (b.runs === 6) batters[bat].sixes += 1;

    const bowl = b.bowler || 'Unknown';
    if (!bowlers[bowl]) bowlers[bowl] = { name: bowl, wickets: 0, runsConceded: 0, legalBalls: 0 };
    bowlers[bowl].runsConceded += (b.runs || 0) + (b.extras || 0);
    if (b.isLegal !== false) bowlers[bowl].legalBalls += 1;
    if (b.wicket) bowlers[bowl].wickets += 1;

    const overKey = `${b.innings}-${b.over}`;
    overRuns[overKey] = (overRuns[overKey] || 0) + (b.runs || 0) + (b.extras || 0);
  }

  const topBatters = Object.values(batters).sort((a, b) => b.runs - a.runs);
  const topBowlers = Object.values(bowlers).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

  return {
    totalBalls: balls.length,
    innings1,
    innings2,
    topBatters,
    topBowlers,
    overRuns,
  };
}
