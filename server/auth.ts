import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { DATA_DIR, IS_VERCEL } from './db';

function resolveSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }

  if (IS_VERCEL) {
    const seed =
      process.env.VERCEL_PROJECT_PRODUCTION_URL ||
      process.env.VERCEL_GIT_REPO_ID ||
      process.env.VERCEL_URL ||
      'evaldb-vercel-runtime';
    return crypto.createHash('sha256').update(`evaldb:${seed}`).digest('hex');
  }

  const secretFile = path.join(DATA_DIR, '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface StudentTokenPayload {
  role: 'student';
  attemptId: number;
  studentCode: string;
  studentName?: string;
  studentEmail?: string;
  startedAt?: string;
  deadlineAt?: string;
  exp: number;
}

export interface TeacherTokenPayload {
  role: 'teacher';
  teacherId: number;
  email: string;
  name: string;
  exp: number;
}

export type SessionTokenPayload = StudentTokenPayload | TeacherTokenPayload;

function signPayload(payload: SessionTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function createStudentToken(
  attemptId: number,
  studentCode: string,
  meta?: {
    studentName: string;
    studentEmail: string;
    startedAt: string;
    deadlineAt: string;
  }
): string {
  return signPayload({
    role: 'student',
    attemptId,
    studentCode,
    studentName: meta?.studentName,
    studentEmail: meta?.studentEmail,
    startedAt: meta?.startedAt,
    deadlineAt: meta?.deadlineAt,
    exp: Date.now() + 1000 * 60 * 60 * 6,
  });
}

export function createTeacherToken(teacherId: number, email: string, name: string): string {
  return signPayload({
    role: 'teacher',
    teacherId,
    email,
    name,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  });
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  if (!constantTimeEqual(signature, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  session?: SessionTokenPayload;
}

export function requireRole(role: 'student' | 'teacher') {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload || payload.role !== role) {
      res.status(401).json({ error: 'Session expirée ou accès non autorisé.' });
      return;
    }
    req.session = payload;
    next();
  };
}
