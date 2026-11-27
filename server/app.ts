import crypto from 'node:crypto';
import express from 'express';
import {
  constantTimeEqual,
  createStudentToken,
  createTeacherToken,
  hashPassword,
  requireRole,
  verifyPassword,
  type AuthenticatedRequest,
  type StudentTokenPayload,
  type TeacherTokenPayload,
} from './auth';
import {
  IS_VERCEL,
  db,
  getActiveRecipients,
  getAllQuestions,
  getExamSettings,
  getIncidentsForAttempt,
  getTeacherCount,
  type AttemptRow,
} from './db';
import { buildAllAttemptResults, dispatchTeacherScoreReport, isSmtpConfigured } from './mailer';
import { buildCohortSummary, evaluateExitIncident, gradeAttempt } from '../src/shared/examLogic';
import type {
  AttemptResult,
  EmailDispatchLog,
  OptionKey,
  PublicQuestion,
  QuestionCategory,
  QuestionOption,
  StudentSessionPayload,
} from '../src/shared/types';

export const app = express();
app.use(express.json({ limit: '1mb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

function toPublicQuestions(): PublicQuestion[] {
  return getAllQuestions().map((q) => ({
    id: q.id,
    category: q.category,
    prompt: q.prompt,
    options: q.options,
  }));
}

function resolveStudentAttempt(session: StudentTokenPayload): AttemptRow | undefined {
  const byId = db
    .prepare('SELECT * FROM attempts WHERE id = ?')
    .get(session.attemptId) as unknown as AttemptRow | undefined;

  if (byId && byId.student_code === session.studentCode) {
    return byId;
  }

  if (session.studentEmail) {
    const byEmail = db
      .prepare('SELECT * FROM attempts WHERE exam_id = 1 AND student_email = ?')
      .get(session.studentEmail) as unknown as AttemptRow | undefined;
    if (byEmail) {
      return byEmail;
    }
  }

  // On ephemeral Vercel /tmp instances, re-hydrate an active attempt from signed token claims
  if (IS_VERCEL && session.studentEmail && session.studentName && session.startedAt && session.deadlineAt) {
    const settings = getExamSettings();
    const maxScore = getAllQuestions().length * settings.pointsPerQuestion;
    const inserted = db
      .prepare(`
        INSERT INTO attempts (
          exam_id, student_code, student_name, student_email, status, answers_json,
          warning_count, score, max_score, started_at, deadline_at
        ) VALUES (1, ?, ?, ?, 'in_progress', '{}', 0, 0, ?, ?, ?)
      `)
      .run(
        session.studentCode,
        session.studentName,
        session.studentEmail,
        maxScore,
        session.startedAt,
        session.deadlineAt
      );

    return db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(Number(inserted.lastInsertRowid)) as unknown as AttemptRow | undefined;
  }

  return undefined;
}

function finalizeAttempt(attempt: AttemptRow, targetStatus: 'submitted' | 'locked_cheating'): AttemptResult {
  const settings = getExamSettings();
  const questions = getAllQuestions();
  const answers = JSON.parse(attempt.answers_json || '{}') as Record<string, OptionKey>;
  const incidents = getIncidentsForAttempt(attempt.id);
  const nowIso = new Date().toISOString();

  const result = gradeAttempt({
    attemptId: attempt.id,
    studentCode: attempt.student_code,
    studentName: attempt.student_name,
    studentEmail: attempt.student_email,
    questions,
    answers,
    status: targetStatus,
    pointsPerQuestion: settings.pointsPerQuestion,
    warningCount: attempt.warning_count,
    maxWarnings: settings.maxWarnings,
    startedAt: attempt.started_at,
    submittedAt: nowIso,
    incidents,
    includeDetailedCorrection: settings.revealDetailedCorrection,
  });

  db.prepare(`
    UPDATE attempts
    SET status = ?, score = ?, max_score = ?, submitted_at = ?
    WHERE id = ?
  `).run(targetStatus, result.score, result.maxScore, nowIso, attempt.id);

  return result;
}

function buildResultFromAttempt(attempt: AttemptRow): AttemptResult {
  const settings = getExamSettings();
  const questions = getAllQuestions();
  const answers = JSON.parse(attempt.answers_json || '{}') as Record<string, OptionKey>;
  const incidents = getIncidentsForAttempt(attempt.id);
  return gradeAttempt({
    attemptId: attempt.id,
    studentCode: attempt.student_code,
    studentName: attempt.student_name,
    studentEmail: attempt.student_email,
    questions,
    answers,
    status: attempt.status,
    pointsPerQuestion: settings.pointsPerQuestion,
    warningCount: attempt.warning_count,
    maxWarnings: settings.maxWarnings,
    startedAt: attempt.started_at,
    submittedAt: attempt.submitted_at,
    incidents,
    includeDetailedCorrection: settings.revealDetailedCorrection,
  });
}

// Public exam metadata (no access code, no answers)
app.get('/api/exam/public-info', (_req, res) => {
  const settings = getExamSettings();
  const questions = getAllQuestions();
  const teacherCount = getTeacherCount();
  const envPasscodeConfigured = Boolean(process.env.TEACHER_PASSCODE?.trim());

  res.json({
    exam: {
      id: settings.id,
      title: settings.title,
      subtitle: settings.subtitle,
      durationMinutes: settings.durationMinutes,
      maxWarnings: settings.maxWarnings,
      pointsPerQuestion: settings.pointsPerQuestion,
      documentationAllowed: settings.documentationAllowed,
      revealDetailedCorrection: settings.revealDetailedCorrection,
      autoEmailOnSubmit: settings.autoEmailOnSubmit,
      examOpen: settings.examOpen,
    },
    questionCount: questions.length,
    teacherBootstrapRequired: teacherCount === 0 && !envPasscodeConfigured,
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, runtime: IS_VERCEL ? 'vercel' : 'node' });
});

// Student authentication & single-attempt start/resume (no CNE, no exam access code)
app.post('/api/student/start', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const studentName = typeof body.studentName === 'string' ? body.studentName.trim() : '';
  const studentEmail = typeof body.studentEmail === 'string' ? body.studentEmail.trim().toLowerCase() : '';

  if (!studentName || studentName.length < 2 || studentName.length > 100) {
    res.status(400).json({ error: 'Veuillez saisir votre nom et prénom complets.' });
    return;
  }
  if (!studentEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail) || studentEmail.length > 120) {
    res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
    return;
  }

  const settings = getExamSettings();

  // Check if student already has an attempt by normalized email
  const existing = db
    .prepare('SELECT * FROM attempts WHERE exam_id = 1 AND student_email = ?')
    .get(studentEmail) as unknown as AttemptRow | undefined;

  if (existing) {
    if (existing.student_name.trim().toLowerCase() !== studentName.toLowerCase()) {
      res.status(403).json({
        error:
          'Une tentative est déjà enregistrée pour cette adresse e-mail sous un autre nom. Saisissez exactement votre nom initial.',
      });
      return;
    }

    const token = createStudentToken(existing.id, existing.student_code, {
      studentName: existing.student_name,
      studentEmail: existing.student_email,
      startedAt: existing.started_at,
      deadlineAt: existing.deadline_at,
    });

    if (existing.status === 'in_progress' && new Date(existing.deadline_at).getTime() <= Date.now()) {
      const result = finalizeAttempt(existing, 'submitted');
      const payload: StudentSessionPayload = {
        token,
        student: { code: existing.student_code, name: existing.student_name, email: existing.student_email },
        exam: {
          id: settings.id,
          title: settings.title,
          subtitle: settings.subtitle,
          durationMinutes: settings.durationMinutes,
          maxWarnings: settings.maxWarnings,
          pointsPerQuestion: settings.pointsPerQuestion,
          documentationAllowed: settings.documentationAllowed,
          revealDetailedCorrection: settings.revealDetailedCorrection,
          autoEmailOnSubmit: settings.autoEmailOnSubmit,
          examOpen: settings.examOpen,
        },
        attempt: {
          id: existing.id,
          status: 'submitted',
          startedAt: existing.started_at,
          deadlineAt: existing.deadline_at,
          warningCount: existing.warning_count,
          answers: JSON.parse(existing.answers_json || '{}') as Record<string, OptionKey>,
        },
        result,
      };
      res.json(payload);
      return;
    }

    if (existing.status !== 'in_progress') {
      const result = buildResultFromAttempt(existing);
      const payload: StudentSessionPayload = {
        token,
        student: { code: existing.student_code, name: existing.student_name, email: existing.student_email },
        exam: {
          id: settings.id,
          title: settings.title,
          subtitle: settings.subtitle,
          durationMinutes: settings.durationMinutes,
          maxWarnings: settings.maxWarnings,
          pointsPerQuestion: settings.pointsPerQuestion,
          documentationAllowed: settings.documentationAllowed,
          revealDetailedCorrection: settings.revealDetailedCorrection,
          autoEmailOnSubmit: settings.autoEmailOnSubmit,
          examOpen: settings.examOpen,
        },
        attempt: {
          id: existing.id,
          status: existing.status,
          startedAt: existing.started_at,
          deadlineAt: existing.deadline_at,
          warningCount: existing.warning_count,
          answers: JSON.parse(existing.answers_json || '{}') as Record<string, OptionKey>,
        },
        result,
      };
      res.json(payload);
      return;
    }

    const payload: StudentSessionPayload = {
      token,
      student: { code: existing.student_code, name: existing.student_name, email: existing.student_email },
      exam: {
        id: settings.id,
        title: settings.title,
        subtitle: settings.subtitle,
        durationMinutes: settings.durationMinutes,
        maxWarnings: settings.maxWarnings,
        pointsPerQuestion: settings.pointsPerQuestion,
        documentationAllowed: settings.documentationAllowed,
        revealDetailedCorrection: settings.revealDetailedCorrection,
        autoEmailOnSubmit: settings.autoEmailOnSubmit,
        examOpen: settings.examOpen,
      },
      attempt: {
        id: existing.id,
        status: existing.status,
        startedAt: existing.started_at,
        deadlineAt: existing.deadline_at,
        warningCount: existing.warning_count,
        answers: JSON.parse(existing.answers_json || '{}') as Record<string, OptionKey>,
      },
      questions: toPublicQuestions(),
    };
    res.json(payload);
    return;
  }

  if (!settings.examOpen) {
    res.status(403).json({ error: 'La session d’examen est actuellement fermée par l’enseignant.' });
    return;
  }

  const studentCode = `ETU-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const questions = toPublicQuestions();
  const maxScore = questions.length * settings.pointsPerQuestion;
  const startedAt = new Date();
  const deadlineAt = new Date(startedAt.getTime() + settings.durationMinutes * 60 * 1000);
  const startedAtIso = startedAt.toISOString();
  const deadlineAtIso = deadlineAt.toISOString();

  const insertResult = db
    .prepare(`
      INSERT INTO attempts (
        exam_id, student_code, student_name, student_email, status, answers_json,
        warning_count, score, max_score, started_at, deadline_at
      ) VALUES (1, ?, ?, ?, 'in_progress', '{}', 0, 0, ?, ?, ?)
    `)
    .run(studentCode, studentName, studentEmail, maxScore, startedAtIso, deadlineAtIso);

  const attemptId = Number(insertResult.lastInsertRowid);
  const token = createStudentToken(attemptId, studentCode, {
    studentName,
    studentEmail,
    startedAt: startedAtIso,
    deadlineAt: deadlineAtIso,
  });

  const payload: StudentSessionPayload = {
    token,
    student: { code: studentCode, name: studentName, email: studentEmail },
    exam: {
      id: settings.id,
      title: settings.title,
      subtitle: settings.subtitle,
      durationMinutes: settings.durationMinutes,
      maxWarnings: settings.maxWarnings,
      pointsPerQuestion: settings.pointsPerQuestion,
      documentationAllowed: settings.documentationAllowed,
      revealDetailedCorrection: settings.revealDetailedCorrection,
      autoEmailOnSubmit: settings.autoEmailOnSubmit,
      examOpen: settings.examOpen,
    },
    attempt: {
      id: attemptId,
      status: 'in_progress',
      startedAt: startedAtIso,
      deadlineAt: deadlineAtIso,
      warningCount: 0,
      answers: {},
    },
    questions,
  };

  res.status(201).json(payload);
});

// Save single answer during active exam
app.put('/api/student/answer', requireRole('student'), (req: AuthenticatedRequest, res) => {
  const session = req.session as StudentTokenPayload;
  const body = req.body as Record<string, unknown>;
  const questionId = Number(body.questionId);
  const option = body.option;

  if (!Number.isInteger(questionId) || questionId <= 0) {
    res.status(400).json({ error: 'Identifiant de question invalide.' });
    return;
  }

  const attempt = resolveStudentAttempt(session);

  if (!attempt) {
    res.status(404).json({ error: 'Tentative introuvable.' });
    return;
  }

  if (attempt.status !== 'in_progress') {
    res.status(423).json({ error: 'Le questionnaire est verrouillé.' });
    return;
  }

  if (new Date(attempt.deadline_at).getTime() <= Date.now()) {
    const result = finalizeAttempt(attempt, 'submitted');
    res.status(423).json({ error: 'Temps écoulé.', locked: true, result });
    return;
  }

  const answers = JSON.parse(attempt.answers_json || '{}') as Record<string, OptionKey>;
  if (option === 'A' || option === 'B' || option === 'C' || option === 'D') {
    answers[String(questionId)] = option;
  } else if (option === null) {
    delete answers[String(questionId)];
  } else {
    res.status(400).json({ error: 'Option invalide.' });
    return;
  }

  db.prepare('UPDATE attempts SET answers_json = ? WHERE id = ?').run(JSON.stringify(answers), attempt.id);
  res.json({ ok: true, answers });
});

// Anti-cheat incident recording (leaving exam tab/window)
app.post('/api/student/incident', requireRole('student'), async (req: AuthenticatedRequest, res) => {
  const session = req.session as StudentTokenPayload;
  const body = req.body as Record<string, unknown>;
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 120)
      : 'Sortie de la fenêtre de l’examen';

  const attempt = resolveStudentAttempt(session);

  if (!attempt) {
    res.status(404).json({ error: 'Tentative introuvable.' });
    return;
  }

  if (attempt.status !== 'in_progress') {
    res.json({
      locked: true,
      warningCount: attempt.warning_count,
      result: buildResultFromAttempt(attempt),
    });
    return;
  }

  const settings = getExamSettings();
  const evaluation = evaluateExitIncident(attempt.warning_count, settings.maxWarnings);
  const nowIso = new Date().toISOString();

  db.prepare('UPDATE attempts SET warning_count = ? WHERE id = ?').run(evaluation.nextWarnings, attempt.id);
  db.prepare('INSERT INTO incidents (attempt_id, reason, warning_number, occurred_at) VALUES (?, ?, ?, ?)').run(
    attempt.id,
    reason,
    evaluation.nextWarnings,
    nowIso
  );

  const updatedAttempt = db
    .prepare('SELECT * FROM attempts WHERE id = ?')
    .get(attempt.id) as unknown as AttemptRow;

  if (evaluation.shouldLockForCheating) {
    const result = finalizeAttempt(updatedAttempt, 'locked_cheating');
    if (settings.autoEmailOnSubmit && getActiveRecipients().some((r) => r.active)) {
      await dispatchTeacherScoreReport().catch((err) => console.error('Auto email dispatch error:', err));
    }
    res.json({
      locked: true,
      warningCount: evaluation.nextWarnings,
      maxWarnings: settings.maxWarnings,
      remainingBeforeLock: 0,
      result,
    });
    return;
  }

  res.json({
    locked: false,
    warningCount: evaluation.nextWarnings,
    maxWarnings: settings.maxWarnings,
    remainingBeforeLock: evaluation.remainingBeforeLock,
  });
});

// Submit and lock exam immediately
app.post('/api/student/submit', requireRole('student'), async (req: AuthenticatedRequest, res) => {
  const session = req.session as StudentTokenPayload;
  const attempt = resolveStudentAttempt(session);

  if (!attempt) {
    res.status(404).json({ error: 'Tentative introuvable.' });
    return;
  }

  if (attempt.status !== 'in_progress') {
    res.json({ result: buildResultFromAttempt(attempt), alreadyLocked: true });
    return;
  }

  const body = req.body as Record<string, unknown>;
  if (body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)) {
    const merged = JSON.parse(attempt.answers_json || '{}') as Record<string, OptionKey>;
    for (const [k, v] of Object.entries(body.answers as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && (v === 'A' || v === 'B' || v === 'C' || v === 'D')) {
        merged[k] = v;
      }
    }
    db.prepare('UPDATE attempts SET answers_json = ? WHERE id = ?').run(JSON.stringify(merged), attempt.id);
    attempt.answers_json = JSON.stringify(merged);
  }

  const result = finalizeAttempt(attempt, 'submitted');
  const settings = getExamSettings();
  let autoReportLog: EmailDispatchLog | null = null;
  if (settings.autoEmailOnSubmit && getActiveRecipients().some((r) => r.active)) {
    autoReportLog = await dispatchTeacherScoreReport().catch((err) => {
      console.error('Auto email dispatch error:', err);
      return null;
    });
  }

  res.json({ result, autoReportSent: Boolean(autoReportLog) });
});

// First-run primary teacher bootstrap (locks automatically once claimed or if TEACHER_PASSCODE is set)
app.post('/api/teacher/bootstrap', (req, res) => {
  const envPasscode = process.env.TEACHER_PASSCODE?.trim();
  if (envPasscode) {
    res.status(403).json({ error: 'L’accès enseignant est géré par la variable serveur TEACHER_PASSCODE.' });
    return;
  }
  if (getTeacherCount() > 0) {
    res.status(409).json({ error: 'Le compte enseignant principal est déjà configuré. Veuillez vous connecter.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!name || name.length < 2 || name.length > 80) {
    res.status(400).json({ error: 'Veuillez saisir votre nom complet.' });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const passwordHash = hashPassword(password);

  const insertTeacher = db
    .prepare('INSERT INTO teachers (name, email, password_hash, is_primary, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(name, email, passwordHash, nowIso);

  db.prepare(
    'INSERT OR IGNORE INTO teacher_recipients (name, email, active, created_at) VALUES (?, ?, 1, ?)'
  ).run(name, email, nowIso);

  const teacherId = Number(insertTeacher.lastInsertRowid);
  const token = createTeacherToken(teacherId, email, name);

  res.status(201).json({
    token,
    teacher: { id: teacherId, name, email, isPrimary: true },
  });
});

// Teacher sign-in
app.post('/api/teacher/login', (req, res) => {
  const body = req.body as Record<string, unknown>;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!password) {
    res.status(400).json({ error: 'Mot de passe requis.' });
    return;
  }

  const envPasscode = process.env.TEACHER_PASSCODE?.trim();
  if (envPasscode && constantTimeEqual(password, envPasscode)) {
    const teacherEmail = email || 'enseignant@usms.ma';
    const token = createTeacherToken(0, teacherEmail, 'Enseignant');
    res.json({
      token,
      teacher: { id: 0, name: 'Enseignant', email: teacherEmail, isPrimary: true },
    });
    return;
  }

  if (!email) {
    res.status(400).json({ error: 'Adresse e-mail requise.' });
    return;
  }

  const teacher = db
    .prepare('SELECT id, name, email, password_hash, is_primary FROM teachers WHERE email = ?')
    .get(email) as
    | { id: number; name: string; email: string; password_hash: string; is_primary: number }
    | undefined;

  if (!teacher || !verifyPassword(password, teacher.password_hash)) {
    res.status(401).json({ error: 'Identifiants enseignant invalides.' });
    return;
  }

  const token = createTeacherToken(teacher.id, teacher.email, teacher.name);
  res.json({
    token,
    teacher: {
      id: teacher.id,
      name: teacher.name,
      email: teacher.email,
      isPrimary: Boolean(teacher.is_primary),
    },
  });
});

// Teacher Dashboard State
app.get('/api/teacher/dashboard', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const teacherSession = req.session as TeacherTokenPayload;
  const settings = getExamSettings();
  const questions = getAllQuestions();
  const { results, inProgressCount } = buildAllAttemptResults(true);
  const summary = buildCohortSummary(results, inProgressCount);
  const recipients = getActiveRecipients();

  const emailLogRows = db
    .prepare('SELECT * FROM email_logs ORDER BY id DESC LIMIT 20')
    .all() as Array<{
    id: number;
    subject: string;
    recipients_json: string;
    status: 'sent' | 'archived_outbox' | 'failed';
    student_count: number;
    html_body: string;
    text_body: string;
    csv_content: string;
    error_message: string | null;
    created_at: string;
  }>;

  const emailLogs: EmailDispatchLog[] = emailLogRows.map((row) => ({
    id: row.id,
    subject: row.subject,
    recipients: JSON.parse(row.recipients_json) as string[],
    status: row.status,
    studentCount: row.student_count,
    htmlBody: row.html_body,
    textBody: row.text_body,
    csvContent: row.csv_content,
    errorMessage: row.error_message,
    createdAt: row.created_at,
  }));

  res.json({
    teacher: {
      id: teacherSession.teacherId,
      name: teacherSession.name,
      email: teacherSession.email,
    },
    settings,
    questions,
    results,
    summary,
    recipients,
    emailLogs,
    smtpConfigured: isSmtpConfigured(),
  });
});

// Update exam settings
app.put('/api/teacher/settings', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const body = req.body as Record<string, unknown>;
  const current = getExamSettings();

  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : current.title;
  const subtitle =
    typeof body.subtitle === 'string' && body.subtitle.trim() ? body.subtitle.trim().slice(0, 160) : current.subtitle;
  const accessCode =
    typeof body.accessCode === 'string' && body.accessCode.trim()
      ? body.accessCode.trim().slice(0, 40)
      : current.accessCode;
  const durationMinutes =
    typeof body.durationMinutes === 'number' && body.durationMinutes >= 5 && body.durationMinutes <= 240
      ? Math.round(body.durationMinutes)
      : current.durationMinutes;
  const maxWarnings =
    typeof body.maxWarnings === 'number' && body.maxWarnings >= 1 && body.maxWarnings <= 10
      ? Math.round(body.maxWarnings)
      : current.maxWarnings;
  const revealDetailedCorrection =
    typeof body.revealDetailedCorrection === 'boolean'
      ? body.revealDetailedCorrection
      : current.revealDetailedCorrection;
  const autoEmailOnSubmit =
    typeof body.autoEmailOnSubmit === 'boolean' ? body.autoEmailOnSubmit : current.autoEmailOnSubmit;
  const examOpen = typeof body.examOpen === 'boolean' ? body.examOpen : current.examOpen;

  db.prepare(`
    UPDATE exam_settings
    SET title = ?, subtitle = ?, access_code = ?, duration_minutes = ?, max_warnings = ?,
        reveal_detailed_correction = ?, auto_email_on_submit = ?, exam_open = ?
    WHERE id = 1
  `).run(
    title,
    subtitle,
    accessCode,
    durationMinutes,
    maxWarnings,
    revealDetailedCorrection ? 1 : 0,
    autoEmailOnSubmit ? 1 : 0,
    examOpen ? 1 : 0
  );

  res.json({ settings: getExamSettings() });
});

// Add a new QCM question
app.post('/api/teacher/questions', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const body = req.body as Record<string, unknown>;
  const category = body.category as QuestionCategory;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const options = body.options as QuestionOption[];
  const correctOption = body.correctOption as OptionKey;
  const explanation = typeof body.explanation === 'string' ? body.explanation.trim() : '';

  if (!['SQL', 'NoSQL', 'MongoDB', 'Neo4j'].includes(category)) {
    res.status(400).json({ error: 'Catégorie invalide.' });
    return;
  }
  if (!prompt || prompt.length < 4) {
    res.status(400).json({ error: 'Intitulé de question requis.' });
    return;
  }
  if (!Array.isArray(options) || options.length !== 4 || options.some((o) => !o.text?.trim())) {
    res.status(400).json({ error: 'Quatre choix de réponse (A, B, C, D) sont requis.' });
    return;
  }
  if (!['A', 'B', 'C', 'D'].includes(correctOption)) {
    res.status(400).json({ error: 'Bonne réponse invalide.' });
    return;
  }

  const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM questions').get() as { m: number };
  const result = db
    .prepare(`
      INSERT INTO questions (sort_order, category, prompt, options_json, correct_option, explanation)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(maxSort.m + 1, category, prompt, JSON.stringify(options), correctOption, explanation);

  res.status(201).json({ id: Number(result.lastInsertRowid), questions: getAllQuestions() });
});

// Update an existing QCM question
app.put('/api/teacher/questions/:id', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const body = req.body as Record<string, unknown>;
  const category = body.category as QuestionCategory;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const options = body.options as QuestionOption[];
  const correctOption = body.correctOption as OptionKey;
  const explanation = typeof body.explanation === 'string' ? body.explanation.trim() : '';

  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID question invalide.' });
    return;
  }
  if (!['SQL', 'NoSQL', 'MongoDB', 'Neo4j'].includes(category) || !prompt || !Array.isArray(options) || options.length !== 4) {
    res.status(400).json({ error: 'Données de question invalides.' });
    return;
  }
  if (!['A', 'B', 'C', 'D'].includes(correctOption)) {
    res.status(400).json({ error: 'Bonne réponse invalide.' });
    return;
  }

  db.prepare(`
    UPDATE questions
    SET category = ?, prompt = ?, options_json = ?, correct_option = ?, explanation = ?
    WHERE id = ?
  `).run(category, prompt, JSON.stringify(options), correctOption, explanation, id);

  res.json({ questions: getAllQuestions() });
});

// Unlock/reset a student's attempt (teacher-only exception)
app.delete('/api/teacher/attempts/:id', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const attemptId = Number(req.params.id);
  if (!Number.isInteger(attemptId) || attemptId <= 0) {
    res.status(400).json({ error: 'Identifiant de tentative invalide.' });
    return;
  }
  db.prepare('DELETE FROM attempts WHERE id = ?').run(attemptId);
  const { results, inProgressCount } = buildAllAttemptResults(true);
  res.json({ results, summary: buildCohortSummary(results, inProgressCount) });
});

// Manage teacher email recipients
app.post('/api/teacher/recipients', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const body = req.body as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Nom de l’enseignant requis.' });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Adresse e-mail invalide.' });
    return;
  }

  const nowIso = new Date().toISOString();
  try {
    db.prepare('INSERT INTO teacher_recipients (name, email, active, created_at) VALUES (?, ?, 1, ?)').run(
      name,
      email,
      nowIso
    );
  } catch {
    res.status(409).json({ error: 'Cet e-mail enseignant figure déjà dans la liste.' });
    return;
  }

  res.status(201).json({ recipients: getActiveRecipients() });
});

app.patch('/api/teacher/recipients/:id', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const body = req.body as Record<string, unknown>;
  const active = Boolean(body.active);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  db.prepare('UPDATE teacher_recipients SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  res.json({ recipients: getActiveRecipients() });
});

app.delete('/api/teacher/recipients/:id', requireRole('teacher'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  db.prepare('DELETE FROM teacher_recipients WHERE id = ?').run(id);
  res.json({ recipients: getActiveRecipients() });
});

// Send detailed score report email to every active teacher
app.post('/api/teacher/reports/send', requireRole('teacher'), async (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const onlyEmails = Array.isArray(body.onlyEmails)
    ? body.onlyEmails.filter((e): e is string => typeof e === 'string')
    : undefined;

  const log = await dispatchTeacherScoreReport({ onlyEmails });
  res.json({ log, smtpConfigured: isSmtpConfigured() });
});

app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Route API introuvable.' });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled Express error:', err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Erreur interne du serveur d’examen.' });
});

export default app;
