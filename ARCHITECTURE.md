# Architecture — Krikbuzz Live

## System Diagram

```mermaid
flowchart LR
  Client["Mobile Web Client (Next.js)"] -- "HTTP REST" --> API["Express API"]
  Client -- "WS /ws?matchId=demo&since=seq" --> WSHub["WebSocket Hub"]
  Sim["Demo Ball Simulator (2.8s)"] --> Store["Firestore / Local JSON Store"]
  Sim --> WSHub
  API --> Store
  API --> AI["Gemini 2.5 Flash (Commentary, Moderation, Ask)"]
  WSHub --> Store
```

## Data Model

- **users:** `id`, `email`, `name`, `role` (`fan` | `admin`), `passwordHash`, `createdAt`
- **matches:** `id`, `title`, `teamA`, `teamB`, `status`, `currentInnings`, `maxOvers`
- **balls (subcollection per match):** `seq` (monotonically increasing integer), `innings`, `over`, `ballInOver`, `isLegal`, `runs`, `extras`, `extraType`, `wicket`, `wicketType`, `batsman`, `bowler`, `commentary`, `createdAt`
- **predictions:** `id`, `matchId`, `userId`, `userName`, `innings`, `over`, `bucket` (`0-5` | `6-10` | `11+`), `points`, `createdAt`
- **chat (subcollection per match):** `id`, `matchId`, `userId`, `userName`, `text`, `createdAt`

## Key Design Decisions & Walkthrough Q&A

1. **How a reconnecting fan gets missed balls:**
   The client tracks `lastSeqRef` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. On connect, `wsHub.js` buffers any incoming live events, queries `balls` where `seq > since` ordered by `seq ASC`, streams them to the client, and then flushes the buffer (deduplicating by `seq`).
2. **How we stop the AI from inventing stats:**
   `computeMatchStats(balls)` computes exact aggregates (score, overs, run rate, top batters, top bowlers) from persisted ball records. `askMatchAI` passes only that verified JSON to Gemini with strict instructions to refuse any question not answerable from the provided data.
3. **What breaks first at 100,000 fans:**
   A single Node.js WebSocket process will hit file-descriptor / memory limits and event-loop saturation during JSON serialization + fan-out. The fix is horizontal scaling behind a load balancer with **Redis Pub/Sub** (or dedicated edge WebSocket gateways) and pre-serializing each ball payload once per broadcast.
