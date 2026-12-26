import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from './store.js';

const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-prod';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    req.user = verifyToken(token);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  return next();
}

export async function signup({ email, password, name, role = 'fan' }) {
  if (!email || !password || !name) {
    const err = new Error('email, password, and name are required');
    err.status = 400;
    throw err;
  }
  const existing = await db.getUserByEmail(email);
  if (existing) {
    const err = new Error('Email already registered');
    err.status = 409;
    throw err;
  }
  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: crypto.randomUUID(),
    email: email.toLowerCase().trim(),
    name: name.trim(),
    role: role === 'admin' ? 'admin' : 'fan',
    passwordHash,
    createdAt: new Date().toISOString(),
  };
  await db.createUser(user);
  const safeUser = { id: user.id, email: user.email, name: user.name, role: user.role };
  return { token: signToken(safeUser), user: safeUser };
}

export async function login({ email, password }) {
  if (!email || !password) {
    const err = new Error('email and password are required');
    err.status = 400;
    throw err;
  }
  const user = await db.getUserByEmail(email);
  if (!user) {
    const err = new Error('Invalid credentials');
    err.status = 401;
    throw err;
  }
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    const err = new Error('Invalid credentials');
    err.status = 401;
    throw err;
  }
  const safeUser = { id: user.id, email: user.email, name: user.name, role: user.role };
  return { token: signToken(safeUser), user: safeUser };
}
