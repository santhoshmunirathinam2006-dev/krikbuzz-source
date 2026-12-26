import 'dotenv/config';
import http from 'node:http';
import { db } from './store.js';
import { createApp } from './app.js';
import { attachWebSocketHub } from './wsHub.js';
import { startDemoSimulator } from './simulator.js';

const PORT = Number(process.env.PORT || 4000);

db.init();

const app = createApp();
const server = http.createServer(app);
attachWebSocketHub(server);

server.listen(PORT, () => {
  console.log(`[server] Krikbuzz Live backend listening on http://localhost:${PORT}`);
  startDemoSimulator(2800);
});
