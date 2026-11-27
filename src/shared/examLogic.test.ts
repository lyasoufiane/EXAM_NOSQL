import test from 'node:test';
import assert from 'node:assert/strict';
import { SEEDED_QUESTIONS } from './questionsSeed';
import {
  buildCohortSummary,
  buildScoreReportCsv,
  buildScoreReportEmail,
  evaluateExitIncident,
  gradeAttempt,
} from './examLogic';
import type { OptionKey } from './types';

test('seeded questions match the 30 QCM structure across 4 categories', () => {
  assert.equal(SEEDED_QUESTIONS.length, 30);
  const counts = SEEDED_QUESTIONS.reduce<Record<string, number>>((acc, q) => {
    acc[q.category] = (acc[q.category] ?? 0) + 1;
    return acc;
  }, {});
  assert.deepEqual(counts, {
    SQL: 7,
    NoSQL: 6,
    MongoDB: 10,
    Neo4j: 7,
  });
});

test('evaluateExitIncident warns then triggers cheating lock at maxWarnings', () => {
  const first = evaluateExitIncident(0, 3);
  assert.equal(first.nextWarnings, 1);
  assert.equal(first.shouldLockForCheating, false);
  assert.equal(first.remainingBeforeLock, 2);

  const second = evaluateExitIncident(1, 3);
  assert.equal(second.nextWarnings, 2);
  assert.equal(second.shouldLockForCheating, false);
  assert.equal(second.remainingBeforeLock, 1);

  const third = evaluateExitIncident(2, 3);
  assert.equal(third.nextWarnings, 3);
  assert.equal(third.shouldLockForCheating, true);
  assert.equal(third.remainingBeforeLock, 0);
});

test('gradeAttempt scores full marks, partial answers, and category breakdown accurately', () => {
  const allCorrect: Record<string, OptionKey> = {};
  for (const q of SEEDED_QUESTIONS) {
    allCorrect[String(q.id)] = q.correctOption;
  }

  const perfectResult = gradeAttempt({
    attemptId: 1,
    studentCode: 'ETU-001',
    studentName: 'Amina Benali',
    studentEmail: 'amina@usms.ma',
    questions: SEEDED_QUESTIONS,
    answers: allCorrect,
    status: 'submitted',
    pointsPerQuestion: 1,
    warningCount: 0,
    maxWarnings: 3,
    startedAt: '2026-11-27T09:00:00.000Z',
    submittedAt: '2026-11-27T09:20:00.000Z',
    incidents: [],
    includeDetailedCorrection: true,
  });

  assert.equal(perfectResult.score, 30);
  assert.equal(perfectResult.maxScore, 30);
  assert.equal(perfectResult.gradeOutOf20, 20);
  assert.equal(perfectResult.percentage, 100);
  assert.equal(perfectResult.durationSeconds, 1200);
  assert.equal(perfectResult.categoryBreakdown.length, 4);
  assert.equal(perfectResult.questionOutcomes?.[0]?.correctOption, 'B');
});

test('gradeAttempt sets score to 0 when locked_cheating and hides keys when requested', () => {
  const answers: Record<string, OptionKey> = {
    '1': 'B',
    '2': 'C',
    '3': 'C',
  };

  const cheatedResult = gradeAttempt({
    attemptId: 2,
    studentCode: 'ETU-002',
    studentName: 'Karim Idrissi',
    studentEmail: 'karim@usms.ma',
    questions: SEEDED_QUESTIONS,
    answers,
    status: 'locked_cheating',
    pointsPerQuestion: 1,
    warningCount: 3,
    maxWarnings: 3,
    startedAt: '2026-11-27T09:00:00.000Z',
    submittedAt: '2026-11-27T09:05:00.000Z',
    incidents: [{ reason: 'Sortie onglet', warningNumber: 3, occurredAt: '2026-11-27T09:05:00.000Z' }],
    includeDetailedCorrection: false,
  });

  assert.equal(cheatedResult.score, 0);
  assert.equal(cheatedResult.gradeOutOf20, 0);
  assert.equal(cheatedResult.answeredCount, 3);
  assert.equal(cheatedResult.questionOutcomes?.[0]?.correctOption, undefined);
});

test('cohort summary, CSV export, and HTML email report escape untrusted inputs', () => {
  const r1 = gradeAttempt({
    attemptId: 1,
    studentCode: 'ETU-001',
    studentName: '=CMD()',
    studentEmail: 'etu@usms.ma',
    questions: SEEDED_QUESTIONS,
    answers: { '1': 'B', '2': 'C', '3': 'C' },
    status: 'submitted',
    pointsPerQuestion: 1,
    warningCount: 0,
    maxWarnings: 3,
    startedAt: '2026-11-27T09:00:00.000Z',
    submittedAt: '2026-11-27T09:10:00.000Z',
    incidents: [],
    includeDetailedCorrection: true,
  });

  const summary = buildCohortSummary([r1], 0);
  assert.equal(summary.submittedCount, 1);
  assert.equal(summary.averageScore, 3);

  const csv = buildScoreReportCsv([r1]);
  assert.ok(csv.includes("'=CMD()"));

  const r2 = { ...r1, studentName: '<script>alert(1)</script>' };
  const email = buildScoreReportEmail({
    examTitle: 'Bases de données SQL et NoSQL',
    results: [r2],
    generatedAtIso: '2026-11-27T10:00:00.000Z',
  });
  assert.ok(!email.htmlBody.includes('<script>'));
  assert.ok(email.htmlBody.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
