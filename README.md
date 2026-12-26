# Krikbuzz Live

Real-time cricket match centre with AI commentary, over predictions, live leaderboard, fan chat, and "Ask the match".

## Quick Start (Local)

1. **Backend (API + WebSocket `/ws` + Demo Simulator):**
   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm run dev
   ```
   Runs on `http://localhost:4000`.

2. **Frontend (Next.js mobile-first UI):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Runs on `http://localhost:3000`.

## Connect Firebase Firestore (24/7 Persistence)

1. In Firebase Console (`kricket-b0504`), go to **Project Settings -> Service accounts -> Generate new private key**.
2. Save the downloaded JSON as `backend/serviceAccountKey.json` (ignored by `.gitignore`).
3. Restart the backend — it automatically connects to Firestore.

## Test Logins

Sign up via `POST /api/auth/signup` or the UI:
- **Fan account:** Sign up with any email/password (defaults to `role: "fan"`).
- **Admin account (for `POST /api/matches/:id/simulate`):** Sign up via `POST /api/auth/signup` with `"role": "admin"`.

## Feature Status

| Requirement | Status | Notes |
| :--- | :--- | :--- |
| M1 Auth & Roles | Done | JWT Bearer auth, `fan` & `admin` enforced server-side |
| M2 Live Feed & Scorecard | Done | Sequenced `seq` balls, legal-ball overs, runs, wickets, CRR |
| M3 Realtime & Replay | Done | `/ws?matchId=demo&since=<seq>` replays missed balls before live |
| M4 Predictions & Leaderboard | Done | `0-5`, `6-10`, `11+`, over-locked, 10/3-pt scoring |
| M5 Fan Chat | Done | Realtime WS broadcast, 5 msgs/10s rate limit (`429`), AI moderation (`422`) |
| M6 AI Commentary & Ask | Done | Non-blocking 1-line commentary + grounded `/ask` |
| M7 Product Quality | Done | Mobile-first UI, loading/empty/error states, `aria-live` |

## Contract & Unit Tests

```bash
cd backend
npm test
```

## AI Usage Log

- **Gemini (`gemini-2.5-flash`):** Used for 1-line ball commentary (async, non-blocking), chat moderation, and grounded "Ask the match" Q&A (with deterministic fallbacks when `GEMINI_API_KEY` is unset).
- **Coding Assistant:** Used Antigravity to scaffold, implement, and test the backend, WebSocket hub, and Next.js frontend.
