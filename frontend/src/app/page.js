'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const WS_URL = process.env.NEXT_PUBLIC_WS_URL || API_URL.replace(/^http/, 'ws');

function computeScorecard(balls, innings) {
  const filtered = balls.filter((b) => b.innings === innings);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  for (const b of filtered) {
    runs += (b.runs || 0) + (b.extras || 0);
    if (b.wicket) wickets += 1;
    if (b.isLegal !== false) legalBalls += 1;
  }
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const runRate = legalBalls > 0 ? (runs / (legalBalls / 6)).toFixed(2) : '0.00';
  return { runs, wickets, overs, runRate, currentOver: Math.floor(legalBalls / 6) + 1 };
}

export default function HomePage() {
  const [matchId] = useState('demo');
  const [balls, setBalls] = useState([]);
  const [wsStatus, setWsStatus] = useState('connecting');
  const [tab, setTab] = useState('feed');
  const [user, setUser] = useState(null);
  const [token, setToken] = useState('');
  const [authMode, setAuthMode] = useState(null);
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');

  const [predStatus, setPredStatus] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState('');

  const [askInput, setAskInput] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [askLoading, setAskLoading] = useState(false);

  const lastSeqRef = useRef(0);

  useEffect(() => {
    const savedToken = localStorage.getItem('kb_token');
    const savedUser = localStorage.getItem('kb_user');
    if (savedToken && savedUser) {
      setToken(savedToken);
      setUser(JSON.parse(savedUser));
    }
  }, []);

  // WebSocket with automatic reconnect & since=<lastSeq> replay
  useEffect(() => {
    let ws;
    let reconnectTimer;
    let unmounted = false;

    function connect() {
      if (unmounted) return;
      setWsStatus('connecting');
      ws = new WebSocket(`${WS_URL}/ws?matchId=${matchId}&since=${lastSeqRef.current}`);

      ws.onopen = () => setWsStatus('live');
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ball') {
          if (msg.seq > lastSeqRef.current) lastSeqRef.current = msg.seq;
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            return [...prev, msg].sort((a, b) => a.seq - b.seq);
          });
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
          );
        } else if (msg.type === 'chat') {
          setChatMessages((prev) => [...prev.slice(-49), msg]);
        } else if (msg.type === 'match_reset') {
          lastSeqRef.current = 0;
          setBalls([]);
        }
      };
      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 1500);
      };
    }

    connect();
    fetch(`${API_URL}/api/matches/${matchId}/chat`)
      .then((r) => r.json())
      .then((d) => setChatMessages(d.messages || []))
      .catch(() => {});

    return () => {
      unmounted = true;
      clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [matchId]);

  const currentInnings = useMemo(() => {
    const last = balls[balls.length - 1];
    return last ? last.innings : 1;
  }, [balls]);

  const scorecard = useMemo(() => computeScorecard(balls, currentInnings), [balls, currentInnings]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError('');
    const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    try {
      const res = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(authForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auth failed');
      setToken(data.token);
      setUser(data.user);
      localStorage.setItem('kb_token', data.token);
      localStorage.setItem('kb_user', JSON.stringify(data.user));
      setAuthMode(null);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  function logout() {
    setToken('');
    setUser(null);
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
  }

  async function submitPrediction(bucket) {
    if (!token) return setAuthMode('login');
    setPredStatus('Submitting...');
    const targetOver = scorecard.currentOver + 1;
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ innings: currentInnings, over: targetOver, bucket }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      setPredStatus(`Locked in ${bucket} runs for Over ${targetOver}!`);
      loadLeaderboard();
    } catch (err) {
      setPredStatus(err.message);
    }
  }

  async function loadLeaderboard() {
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/leaderboard`);
      const data = await res.json();
      setLeaderboard(data.leaderboard || []);
    } catch {}
  }

  async function sendChat(e) {
    e.preventDefault();
    if (!token) return setAuthMode('login');
    if (!chatInput.trim()) return;
    setChatError('');
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: chatInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send');
      setChatInput('');
    } catch (err) {
      setChatError(err.message);
    }
  }

  async function askMatch(e) {
    e.preventDefault();
    if (!askInput.trim()) return;
    setAskLoading(true);
    setAskAnswer('');
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: askInput }),
      });
      const data = await res.json();
      setAskAnswer(data.answer || data.error || 'No answer');
    } catch {
      setAskAnswer('Could not reach AI service.');
    } finally {
      setAskLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg font-extrabold tracking-tight text-emerald-400">Krikbuzz</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                wsStatus === 'live'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {wsStatus}
            </span>
          </div>
          {user ? (
            <button onClick={logout} className="text-xs text-slate-400 hover:text-white">
              {user.name} (Log out)
            </button>
          ) : (
            <button
              onClick={() => setAuthMode('login')}
              className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950"
            >
              Sign in
            </button>
          )}
        </div>

        {/* Sticky Live Scoreboard */}
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900 p-3" aria-live="polite">
          <div className="flex items-baseline justify-between">
            <div>
              <p className="text-xs font-medium text-slate-400">IND vs AUS • Innings {currentInnings}</p>
              <p className="text-2xl font-bold tracking-tight">
                {scorecard.runs}/{scorecard.wickets}{' '}
                <span className="text-sm font-normal text-slate-400">({scorecard.overs} ov)</span>
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-400">CRR</p>
              <p className="text-lg font-semibold text-emerald-400">{scorecard.runRate}</p>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="mt-3 grid grid-cols-4 gap-1 rounded-lg bg-slate-900 p-1 text-xs font-medium">
          {[
            ['feed', 'Live'],
            ['predict', 'Predict'],
            ['chat', 'Chat'],
            ['ask', 'Ask AI'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => {
                setTab(key);
                if (key === 'predict') loadLeaderboard();
              }}
              className={`rounded-md py-1.5 transition ${
                tab === key ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-4">
        {tab === 'feed' && (
          <div className="space-y-3">
            {balls.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">Waiting for next delivery...</p>
            ) : (
              [...balls].reverse().map((b) => (
                <div key={b.seq} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>
                      Over {b.over}.{b.ballInOver} • {b.bowler} to {b.batsman}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-bold ${
                        b.wicket
                          ? 'bg-rose-500/20 text-rose-300'
                          : b.runs >= 4
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-200'
                      }`}
                    >
                      {b.wicket ? 'W' : b.extraType ? `${b.extras}${b.extraType[0].toUpperCase()}` : b.runs}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-slate-200">
                    {b.commentary || 'Generating AI commentary...'}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'predict' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <h2 className="text-sm font-semibold">Predict Over {scorecard.currentOver + 1} Runs</h2>
              <p className="mt-1 text-xs text-slate-400">10 pts for exact bucket, 3 pts for adjacent.</p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {['0-5', '6-10', '11+'].map((bucket) => (
                  <button
                    key={bucket}
                    onClick={() => submitPrediction(bucket)}
                    className="rounded-lg border border-slate-700 bg-slate-800 py-2.5 text-sm font-semibold hover:border-emerald-400 hover:text-emerald-300"
                  >
                    {bucket}
                  </button>
                ))}
              </div>
              {predStatus && <p className="mt-2 text-xs text-emerald-400">{predStatus}</p>}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <h3 className="text-sm font-semibold">Leaderboard</h3>
              {leaderboard.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">No predictions scored yet.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {leaderboard.map((entry, idx) => (
                    <li key={entry.userId} className="flex justify-between text-sm">
                      <span>
                        #{idx + 1} {entry.name}
                      </span>
                      <span className="font-semibold text-emerald-400">{entry.points} pts</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === 'chat' && (
          <div className="flex h-[65vh] flex-col">
            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {chatMessages.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">No messages yet. Say hi!</p>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="rounded-lg bg-slate-900 px-3 py-2 text-sm">
                    <span className="font-semibold text-emerald-400">{m.userName}: </span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            {chatError && <p className="mt-1 text-xs text-rose-400">{chatError}</p>}
            <form onSubmit={sendChat} className="mt-2 flex gap-2">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Cheer for your team..."
                className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950"
              >
                Send
              </button>
            </form>
          </div>
        )}

        {tab === 'ask' && (
          <div className="space-y-4">
            <form onSubmit={askMatch} className="space-y-2">
              <label className="block text-xs font-medium text-slate-400">
                Ask anything about the live match stats
              </label>
              <div className="flex gap-2">
                <input
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  placeholder="Who is the top scorer?"
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={askLoading}
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
                >
                  {askLoading ? '...' : 'Ask'}
                </button>
              </div>
            </form>
            {askAnswer && (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-200">
                {askAnswer}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Auth Modal */}
      {authMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-sm space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">
                {authMode === 'signup' ? 'Create Fan Account' : 'Sign In'}
              </h2>
              <button type="button" onClick={() => setAuthMode(null)} className="text-slate-400">
                ✕
              </button>
            </div>
            {authMode === 'signup' && (
              <input
                required
                placeholder="Name"
                value={authForm.name}
                onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
            )}
            <input
              required
              type="email"
              placeholder="Email"
              value={authForm.email}
              onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={authForm.password}
              onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
            {authError && <p className="text-xs text-rose-400">{authError}</p>}
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-slate-950"
            >
              {authMode === 'signup' ? 'Sign Up' : 'Log In'}
            </button>
            <button
              type="button"
              onClick={() => setAuthMode(authMode === 'signup' ? 'login' : 'signup')}
              className="w-full text-center text-xs text-slate-400 hover:text-white"
            >
              {authMode === 'signup' ? 'Already have an account? Sign in' : 'Need an account? Sign up'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
