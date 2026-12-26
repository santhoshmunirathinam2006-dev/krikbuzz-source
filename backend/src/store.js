import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from 'firebase-admin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SERVICE_ACCOUNT_PATH = path.resolve(__dirname, '../serviceAccountKey.json');

let firestore = null;

function initFirestore() {
  if (firestore) return firestore;

  try {
    if (fs.existsSync(SERVICE_ACCOUNT_PATH)) {
      const serviceAccount = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_PATH, 'utf8'));
      if (!admin.apps.length) {
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId: serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID,
        });
      }
      firestore = admin.firestore();
      console.log('[store] Connected to Firebase Firestore via serviceAccountKey.json');
      return firestore;
    }

    if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
      if (!admin.apps.length) {
        admin.initializeApp({
          credential: admin.credential.cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
          }),
        });
      }
      firestore = admin.firestore();
      console.log('[store] Connected to Firebase Firestore via env credentials');
      return firestore;
    }
  } catch (err) {
    console.warn('[store] Firestore init failed, falling back to local JSON store:', err.message);
  }

  return null;
}

// Local JSON fallback store for zero-config local dev & tests
function loadLocalDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const initial = { users: {}, matches: {}, balls: {}, predictions: {}, chat: {} };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

let localDb = null;
function getLocalDb() {
  if (!localDb) localDb = loadLocalDb();
  return localDb;
}
function saveLocalDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(localDb, null, 2));
}

export const db = {
  init() {
    initFirestore();
    if (!firestore) {
      getLocalDb();
      console.log('[store] Using local JSON store at', DB_FILE);
    }
  },

  isFirestore() {
    return Boolean(firestore);
  },

  // --- Users ---
  async getUserByEmail(email) {
    const normalized = email.toLowerCase().trim();
    if (firestore) {
      const snap = await firestore.collection('users').where('email', '==', normalized).limit(1).get();
      return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
    }
    const users = Object.values(getLocalDb().users);
    return users.find((u) => u.email === normalized) || null;
  },

  async getUserById(id) {
    if (firestore) {
      const doc = await firestore.collection('users').doc(id).get();
      return doc.exists ? { id: doc.id, ...doc.data() } : null;
    }
    return getLocalDb().users[id] || null;
  },

  async createUser(user) {
    if (firestore) {
      await firestore.collection('users').doc(user.id).set(user);
      return user;
    }
    getLocalDb().users[user.id] = user;
    saveLocalDb();
    return user;
  },

  // --- Matches ---
  async getMatches() {
    if (firestore) {
      const snap = await firestore.collection('matches').get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }
    return Object.values(getLocalDb().matches);
  },

  async getMatch(id) {
    if (firestore) {
      const doc = await firestore.collection('matches').doc(id).get();
      return doc.exists ? { id: doc.id, ...doc.data() } : null;
    }
    return getLocalDb().matches[id] || null;
  },

  async saveMatch(match) {
    if (firestore) {
      await firestore.collection('matches').doc(match.id).set(match, { merge: true });
      return match;
    }
    getLocalDb().matches[match.id] = { ...(getLocalDb().matches[match.id] || {}), ...match };
    saveLocalDb();
    return getLocalDb().matches[match.id];
  },

  // --- Balls ---
  async addBall(matchId, ball) {
    if (firestore) {
      await firestore.collection('matches').doc(matchId).collection('balls').doc(String(ball.seq)).set(ball);
      return ball;
    }
    const store = getLocalDb();
    if (!store.balls[matchId]) store.balls[matchId] = [];
    store.balls[matchId].push(ball);
    saveLocalDb();
    return ball;
  },

  async updateBallCommentary(matchId, seq, commentary) {
    if (firestore) {
      await firestore.collection('matches').doc(matchId).collection('balls').doc(String(seq)).set({ commentary }, { merge: true });
      return;
    }
    const balls = getLocalDb().balls[matchId] || [];
    const target = balls.find((b) => b.seq === seq);
    if (target) {
      target.commentary = commentary;
      saveLocalDb();
    }
  },

  async getBallsSince(matchId, sinceSeq = 0) {
    if (firestore) {
      const snap = await firestore
        .collection('matches')
        .doc(matchId)
        .collection('balls')
        .where('seq', '>', Number(sinceSeq))
        .orderBy('seq', 'asc')
        .get();
      return snap.docs.map((d) => d.data());
    }
    const balls = getLocalDb().balls[matchId] || [];
    return balls.filter((b) => b.seq > Number(sinceSeq)).sort((a, b) => a.seq - b.seq);
  },

  async clearBalls(matchId) {
    if (firestore) {
      const snap = await firestore.collection('matches').doc(matchId).collection('balls').get();
      const batch = firestore.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      return;
    }
    getLocalDb().balls[matchId] = [];
    saveLocalDb();
  },

  // --- Predictions ---
  async getPrediction(matchId, userId, innings, over) {
    const key = `${matchId}_${userId}_${innings}_${over}`;
    if (firestore) {
      const doc = await firestore.collection('predictions').doc(key).get();
      return doc.exists ? doc.data() : null;
    }
    return getLocalDb().predictions[key] || null;
  },

  async savePrediction(pred) {
    const key = `${pred.matchId}_${pred.userId}_${pred.innings}_${pred.over}`;
    if (firestore) {
      await firestore.collection('predictions').doc(key).set(pred, { merge: true });
      return pred;
    }
    getLocalDb().predictions[key] = pred;
    saveLocalDb();
    return pred;
  },

  async getPredictionsByMatch(matchId) {
    if (firestore) {
      const snap = await firestore.collection('predictions').where('matchId', '==', matchId).get();
      return snap.docs.map((d) => d.data());
    }
    return Object.values(getLocalDb().predictions).filter((p) => p.matchId === matchId);
  },

  // --- Chat ---
  async addChatMessage(matchId, msg) {
    if (firestore) {
      await firestore.collection('matches').doc(matchId).collection('chat').doc(msg.id).set(msg);
      return msg;
    }
    const store = getLocalDb();
    if (!store.chat[matchId]) store.chat[matchId] = [];
    store.chat[matchId].push(msg);
    if (store.chat[matchId].length > 200) store.chat[matchId] = store.chat[matchId].slice(-200);
    saveLocalDb();
    return msg;
  },

  async getChatMessages(matchId, limit = 50) {
    if (firestore) {
      const snap = await firestore
        .collection('matches')
        .doc(matchId)
        .collection('chat')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.data()).reverse();
    }
    const msgs = getLocalDb().chat[matchId] || [];
    return msgs.slice(-limit);
  },
};
