import { GoogleGenerativeAI } from '@google/generative-ai';

let genAI = null;
function getModel() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  if (!genAI) genAI = new GoogleGenerativeAI(key);
  return genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
}

const BANNED_WORDS = [
  'abuse', 'idiot', 'stupid', 'moron', 'kill', 'hate', 'slur', 'fuck', 'shit', 'bitch', 'asshole',
];

export async function generateBallCommentary(ball) {
  const model = getModel();
  if (model) {
    try {
      const prompt = `Write exactly ONE short, energetic cricket commentary line (max 18 words) using ONLY this ball data. Do not invent any players or numbers not in the JSON:
${JSON.stringify({
  over: `${ball.over}.${ball.ballInOver}`,
  batsman: ball.batsman,
  bowler: ball.bowler,
  runs: ball.runs,
  extras: ball.extras,
  extraType: ball.extraType || null,
  wicket: ball.wicket,
  wicketType: ball.wicketType || null,
})}`;
      const result = await model.generateContent(prompt);
      const text = result.response.text().trim().replace(/\n+/g, ' ');
      if (text) return text;
    } catch {
      // Fall back to deterministic commentary
    }
  }

  if (ball.wicket) {
    return `OUT! ${ball.bowler} strikes — ${ball.batsman} departs (${ball.wicketType || 'caught'})!`;
  }
  if (ball.runs === 6) {
    return `MAXIMUM! ${ball.batsman} launches ${ball.bowler} into the stands for 6!`;
  }
  if (ball.runs === 4) {
    return `FOUR! Crisp boundary by ${ball.batsman} off ${ball.bowler}.`;
  }
  if (ball.extraType) {
    return `${ball.extraType.toUpperCase()}! ${ball.bowler} concedes ${ball.extras || 1} extra(s).`;
  }
  if (ball.runs === 0) {
    return `Dot ball. Tight delivery from ${ball.bowler} to ${ball.batsman}.`;
  }
  return `${ball.batsman} works ${ball.bowler} for ${ball.runs} run${ball.runs > 1 ? 's' : ''}.`;
}

export async function moderateChat(text) {
  const lower = text.toLowerCase();
  for (const word of BANNED_WORDS) {
    if (lower.includes(word)) {
      return { allowed: false, reason: 'Message flagged for abusive language' };
    }
  }

  const model = getModel();
  if (model) {
    try {
      const prompt = `Is this cricket fan chat message abusive, hateful, harassing, or spam? Reply with ONLY "ALLOW" or "BLOCK: <short reason>".
Message: ${JSON.stringify(text)}`;
      const result = await model.generateContent(prompt);
      const reply = result.response.text().trim();
      if (reply.toUpperCase().startsWith('BLOCK')) {
        return { allowed: false, reason: reply.replace(/^BLOCK:\s*/i, '') || 'Blocked by AI moderation' };
      }
    } catch {
      // If AI fails, rely on deterministic filter above
    }
  }

  return { allowed: true };
}

export async function askMatchAI(question, stats, match) {
  if (!stats || stats.totalBalls === 0) {
    return 'No balls have been bowled yet in this match, so I cannot answer match stats questions yet.';
  }

  const model = getModel();
  if (model) {
    try {
      const prompt = `You are Krikbuzz Live AI. Answer the user's question using ONLY the verified match data below.
STRICT RULES:
1. Never invent any numbers, players, or events not present in the data.
2. If the data does not contain enough information to answer, clearly say you cannot answer from the available match data.
3. Keep the answer concise (1-3 sentences).

Match: ${match.teamA} vs ${match.teamB} (Status: ${match.status})
Verified Stats:
${JSON.stringify(stats, null, 2)}

Question: ${question}`;
      const result = await model.generateContent(prompt);
      const text = result.response.text().trim();
      if (text) return text;
    } catch {
      // Fallback to deterministic grounded answer
    }
  }

  const q = question.toLowerCase();
  if (q.includes('top scorer') || q.includes('most runs') || q.includes('highest')) {
    const top = stats.topBatters[0];
    return top
      ? `The current top scorer is ${top.name} with ${top.runs} runs off ${top.balls} balls.`
      : 'No batting data is available yet.';
  }
  if (q.includes('wicket') || q.includes('bowler')) {
    const top = stats.topBowlers[0];
    return top
      ? `The leading bowler is ${top.name} with ${top.wickets} wicket(s) for ${top.runsConceded} runs.`
      : 'No bowling data is available yet.';
  }
  if (q.includes('score') || q.includes('run rate')) {
    const inn = stats.innings2.legalBalls > 0 ? stats.innings2 : stats.innings1;
    return `The current score is ${inn.runs}/${inn.wickets} in ${inn.overs} overs (Run Rate: ${inn.runRate}).`;
  }
  return `I can only answer questions about the recorded match stats (score, run rate, top batters, and bowlers). Based on ${stats.totalBalls} recorded deliveries, ${stats.topBatters[0]?.name || 'no batter'} leads with ${stats.topBatters[0]?.runs || 0} runs.`;
}
