import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SEEDED_QUESTIONS } from '../src/shared/questionsSeed';
import type {
  AttemptStatus,
  ExamSettings,
  IncidentLog,
  OptionKey,
  QuestionCategory,
  QuestionOption,
  QuestionWithKey,
  TeacherRecipient,
} from '../src/shared/types';

export const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
export const DATA_DIR = IS_VERCEL
  ? path.join('/tmp', 'evaldb-data')
  : path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'evaldb.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(IS_VERCEL ? 'PRAGMA journal_mode = DELETE;' : 'PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS exam_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    access_code TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 90,
    max_warnings INTEGER NOT NULL DEFAULT 3,
    points_per_question REAL NOT NULL DEFAULT 1,
    documentation_allowed INTEGER NOT NULL DEFAULT 0,
    reveal_detailed_correction INTEGER NOT NULL DEFAULT 1,
    auto_email_on_submit INTEGER NOT NULL DEFAULT 1,
    exam_open INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sort_order INTEGER NOT NULL,
    category TEXT NOT NULL,
    prompt TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_option TEXT NOT NULL,
    explanation TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS teacher_recipients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER NOT NULL DEFAULT 1,
    student_code TEXT NOT NULL,
    student_name TEXT NOT NULL,
    student_email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress',
    answers_json TEXT NOT NULL DEFAULT '{}',
    warning_count INTEGER NOT NULL DEFAULT 0,
    score REAL NOT NULL DEFAULT 0,
    max_score REAL NOT NULL DEFAULT 30,
    started_at TEXT NOT NULL,
    deadline_at TEXT NOT NULL,
    submitted_at TEXT,
    UNIQUE(exam_id, student_code),
    UNIQUE(exam_id, student_email)
  );

  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    warning_number INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    recipients_json TEXT NOT NULL,
    status TEXT NOT NULL,
    student_count INTEGER NOT NULL DEFAULT 0,
    html_body TEXT NOT NULL,
    text_body TEXT NOT NULL,
    csv_content TEXT NOT NULL,
    error_message TEXT,
    created_at TEXT NOT NULL
  );
`);

function seedInitialData() {
  const settingsRow = db.prepare('SELECT id FROM exam_settings WHERE id = 1').get();
  if (!settingsRow) {
    const initialAccessCode = (process.env.EXAM_ACCESS_CODE || 'SQL2026').trim() || 'SQL2026';
    db.prepare(`
      INSERT INTO exam_settings (
        id, title, subtitle, access_code, duration_minutes, max_warnings,
        points_per_question, documentation_allowed, reveal_detailed_correction,
        auto_email_on_submit, exam_open
      ) VALUES (1, ?, ?, ?, 90, 3, 1, 0, 1, 1, 1)
    `).run(
      'Bases de données SQL et NoSQL',
      'Contrôle QCM — SQL, NoSQL, MongoDB & Neo4j',
      initialAccessCode
    );
  }

  const countRow = db.prepare('SELECT COUNT(*) AS count FROM questions').get() as { count: number };
  if (countRow.count === 0) {
    const insertQ = db.prepare(`
      INSERT INTO questions (id, sort_order, category, prompt, options_json, correct_option, explanation)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const q of SEEDED_QUESTIONS) {
      insertQ.run(
        q.id,
        q.id,
        q.category,
        q.prompt,
        JSON.stringify(q.options),
        q.correctOption,
        q.explanation
      );
    }
  }
}

seedInitialData();

export interface ExamSettingsRow extends ExamSettings {
  accessCode: string;
}

export function getExamSettings(): ExamSettingsRow {
  const row = db.prepare('SELECT * FROM exam_settings WHERE id = 1').get() as {
    id: number;
    title: string;
    subtitle: string;
    access_code: string;
    duration_minutes: number;
    max_warnings: number;
    points_per_question: number;
    documentation_allowed: number;
    reveal_detailed_correction: number;
    auto_email_on_submit: number;
    exam_open: number;
  };
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    accessCode: row.access_code,
    durationMinutes: row.duration_minutes,
    maxWarnings: row.max_warnings,
    pointsPerQuestion: row.points_per_question,
    documentationAllowed: Boolean(row.documentation_allowed),
    revealDetailedCorrection: Boolean(row.reveal_detailed_correction),
    autoEmailOnSubmit: Boolean(row.auto_email_on_submit),
    examOpen: Boolean(row.exam_open),
  };
}

export function getAllQuestions(): QuestionWithKey[] {
  const rows = db
    .prepare('SELECT id, category, prompt, options_json, correct_option, explanation FROM questions ORDER BY sort_order ASC, id ASC')
    .all() as Array<{
    id: number;
    category: string;
    prompt: string;
    options_json: string;
    correct_option: string;
    explanation: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    category: r.category as QuestionCategory,
    prompt: r.prompt,
    options: JSON.parse(r.options_json) as QuestionOption[],
    correctOption: r.correct_option as OptionKey,
    explanation: r.explanation,
  }));
}

export interface AttemptRow {
  id: number;
  exam_id: number;
  student_code: string;
  student_name: string;
  student_email: string;
  status: AttemptStatus;
  answers_json: string;
  warning_count: number;
  score: number;
  max_score: number;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
}

export function getIncidentsForAttempt(attemptId: number): IncidentLog[] {
  const rows = db
    .prepare('SELECT id, reason, warning_number, occurred_at FROM incidents WHERE attempt_id = ? ORDER BY id ASC')
    .all(attemptId) as Array<{
    id: number;
    reason: string;
    warning_number: number;
    occurred_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    reason: r.reason,
    warningNumber: r.warning_number,
    occurredAt: r.occurred_at,
  }));
}

export function getTeacherCount(): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM teachers').get() as { count: number };
  return row.count;
}

export function getActiveRecipients(): TeacherRecipient[] {
  const rows = db
    .prepare('SELECT id, name, email, active, created_at FROM teacher_recipients ORDER BY id ASC')
    .all() as Array<{
    id: number;
    name: string;
    email: string;
    active: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    active: Boolean(r.active),
    createdAt: r.created_at,
  }));
}
