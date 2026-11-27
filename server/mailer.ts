import nodemailer from 'nodemailer';
import { db, getActiveRecipients, getAllQuestions, getExamSettings, getIncidentsForAttempt, type AttemptRow } from './db';
import { buildScoreReportCsv, buildScoreReportEmail, gradeAttempt } from '../src/shared/examLogic';
import type { AttemptResult, EmailDispatchLog, OptionKey } from '../src/shared/types';

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

export function buildAllAttemptResults(includeDetailedCorrection = true): {
  results: AttemptResult[];
  inProgressCount: number;
} {
  const settings = getExamSettings();
  const questions = getAllQuestions();
  const rows = db
    .prepare('SELECT * FROM attempts WHERE exam_id = 1 ORDER BY submitted_at DESC, started_at DESC')
    .all() as unknown as AttemptRow[];

  let inProgressCount = 0;
  const results: AttemptResult[] = [];

  for (const row of rows) {
    if (row.status === 'in_progress') {
      inProgressCount += 1;
    }
    const answers = JSON.parse(row.answers_json || '{}') as Record<string, OptionKey>;
    const incidents = getIncidentsForAttempt(row.id);
    results.push(
      gradeAttempt({
        attemptId: row.id,
        studentCode: row.student_code,
        studentName: row.student_name,
        studentEmail: row.student_email,
        questions,
        answers,
        status: row.status,
        pointsPerQuestion: settings.pointsPerQuestion,
        warningCount: row.warning_count,
        maxWarnings: settings.maxWarnings,
        startedAt: row.started_at,
        submittedAt: row.submitted_at,
        incidents,
        includeDetailedCorrection,
      })
    );
  }

  return { results, inProgressCount };
}

export async function dispatchTeacherScoreReport(options?: {
  onlyEmails?: string[];
}): Promise<EmailDispatchLog> {
  const settings = getExamSettings();
  const activeRecipients = getActiveRecipients().filter((r) => r.active);
  const targetEmails =
    options?.onlyEmails && options.onlyEmails.length > 0
      ? options.onlyEmails
      : activeRecipients.map((r) => r.email);

  const uniqueEmails = Array.from(new Set(targetEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)));
  const { results, inProgressCount } = buildAllAttemptResults(true);
  const finalizedResults = results.filter((r) => r.status !== 'in_progress');
  const nowIso = new Date().toISOString();

  const { subject, htmlBody, textBody } = buildScoreReportEmail({
    examTitle: settings.title,
    results: finalizedResults.length > 0 ? finalizedResults : results,
    inProgressCount,
    generatedAtIso: nowIso,
  });
  const csvContent = buildScoreReportCsv(results);

  let status: 'sent' | 'archived_outbox' | 'failed' = 'archived_outbox';
  let errorMessage: string | null = null;

  if (uniqueEmails.length === 0) {
    status = 'failed';
    errorMessage = 'Aucun destinataire enseignant actif configuré.';
  } else if (isSmtpConfigured()) {
    try {
      const port = Number(process.env.SMTP_PORT || '587');
      const secure = process.env.SMTP_SECURE === 'true' || port === 465;
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      const fromAddress = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER!;
      await transporter.sendMail({
        from: fromAddress,
        to: uniqueEmails.join(', '),
        subject,
        text: textBody,
        html: htmlBody,
        attachments: [
          {
            filename: 'rapport_scores_qcm.csv',
            content: csvContent,
            contentType: 'text/csv; charset=utf-8',
          },
        ],
      });
      status = 'sent';
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'Erreur SMTP lors de l’envoi.';
    }
  } else {
    status = 'archived_outbox';
    errorMessage = null;
  }

  const insertResult = db
    .prepare(`
      INSERT INTO email_logs (
        subject, recipients_json, status, student_count, html_body, text_body, csv_content, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      subject,
      JSON.stringify(uniqueEmails),
      status,
      results.length,
      htmlBody,
      textBody,
      csvContent,
      errorMessage,
      nowIso
    );

  return {
    id: Number(insertResult.lastInsertRowid),
    subject,
    recipients: uniqueEmails,
    status,
    studentCount: results.length,
    htmlBody,
    textBody,
    csvContent,
    errorMessage,
    createdAt: nowIso,
  };
}
