import type {
  AttemptResult,
  AttemptStatus,
  CategoryScore,
  CohortReportSummary,
  IncidentLog,
  OptionKey,
  QuestionCategory,
  QuestionOutcome,
  QuestionWithKey,
} from './types';

const CATEGORY_ORDER: QuestionCategory[] = ['SQL', 'NoSQL', 'MongoDB', 'Neo4j'];

export function evaluateExitIncident(
  currentWarnings: number,
  maxWarnings: number
): {
  nextWarnings: number;
  shouldLockForCheating: boolean;
  remainingBeforeLock: number;
} {
  const safeMax = Math.max(1, maxWarnings);
  const nextWarnings = currentWarnings + 1;
  const shouldLockForCheating = nextWarnings >= safeMax;
  const remainingBeforeLock = Math.max(0, safeMax - nextWarnings);
  return {
    nextWarnings,
    shouldLockForCheating,
    remainingBeforeLock,
  };
}

export function gradeAttempt(params: {
  attemptId: number;
  studentCode: string;
  studentName: string;
  studentEmail: string;
  questions: QuestionWithKey[];
  answers: Record<string, OptionKey | string | undefined>;
  status: AttemptStatus;
  pointsPerQuestion: number;
  warningCount: number;
  maxWarnings: number;
  startedAt: string;
  submittedAt: string | null;
  incidents: IncidentLog[];
  includeDetailedCorrection: boolean;
}): AttemptResult {
  const {
    attemptId,
    studentCode,
    studentName,
    studentEmail,
    questions,
    answers,
    status,
    pointsPerQuestion,
    warningCount,
    maxWarnings,
    startedAt,
    submittedAt,
    incidents,
    includeDetailedCorrection,
  } = params;

  const categoryTotals = new Map<QuestionCategory, { correct: number; total: number }>();
  for (const cat of CATEGORY_ORDER) {
    categoryTotals.set(cat, { correct: 0, total: 0 });
  }

  let correctCount = 0;
  let answeredCount = 0;

  const questionOutcomes: QuestionOutcome[] = questions.map((q) => {
    const rawSelected = answers[String(q.id)];
    const selectedOption: OptionKey | null =
      rawSelected === 'A' || rawSelected === 'B' || rawSelected === 'C' || rawSelected === 'D'
        ? rawSelected
        : null;

    if (selectedOption !== null) {
      answeredCount += 1;
    }

    const isCorrect = selectedOption === q.correctOption;
    if (isCorrect) {
      correctCount += 1;
    }

    const bucket = categoryTotals.get(q.category) ?? { correct: 0, total: 0 };
    bucket.total += 1;
    if (isCorrect) {
      bucket.correct += 1;
    }
    categoryTotals.set(q.category, bucket);

    return {
      questionId: q.id,
      category: q.category,
      prompt: q.prompt,
      selectedOption,
      ...(includeDetailedCorrection
        ? { correctOption: q.correctOption, explanation: q.explanation }
        : {}),
      isCorrect,
    };
  });

  const maxScore = questions.length * pointsPerQuestion;
  const rawScore = correctCount * pointsPerQuestion;
  // If disqualified for cheating, official grade is 0 while raw progress is still transparent via answeredCount
  const effectiveScore = status === 'locked_cheating' ? 0 : rawScore;
  const percentage = maxScore > 0 ? Math.round((effectiveScore / maxScore) * 1000) / 10 : 0;
  const gradeOutOf20 = maxScore > 0 ? Math.round((effectiveScore / maxScore) * 200) / 10 : 0;

  const startMs = new Date(startedAt).getTime();
  const endMs = submittedAt ? new Date(submittedAt).getTime() : Date.now();
  const durationSeconds = Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(0, Math.round((endMs - startMs) / 1000))
    : 0;

  const categoryBreakdown: CategoryScore[] = CATEGORY_ORDER.map((cat) => {
    const bucket = categoryTotals.get(cat) ?? { correct: 0, total: 0 };
    return {
      category: cat,
      correct: bucket.correct,
      total: bucket.total,
      percentage: bucket.total > 0 ? Math.round((bucket.correct / bucket.total) * 100) : 0,
    };
  }).filter((c) => c.total > 0);

  return {
    attemptId,
    studentCode,
    studentName,
    studentEmail,
    status,
    score: effectiveScore,
    maxScore,
    gradeOutOf20,
    percentage,
    answeredCount,
    warningCount,
    maxWarnings,
    startedAt,
    submittedAt,
    durationSeconds,
    categoryBreakdown,
    questionOutcomes,
    incidents,
  };
}

export function buildCohortSummary(
  results: AttemptResult[],
  inProgressCount = 0
): CohortReportSummary {
  const finalized = results.filter((r) => r.status !== 'in_progress');
  const submittedCount = finalized.filter((r) => r.status === 'submitted').length;
  const cheatingCount = finalized.filter((r) => r.status === 'locked_cheating').length;

  if (finalized.length === 0) {
    return {
      totalStudents: results.length + inProgressCount,
      submittedCount: 0,
      cheatingCount: 0,
      inProgressCount,
      averageScore: 0,
      averageOutOf20: 0,
      highestScore: 0,
      lowestScore: 0,
      passRatePercentage: 0,
    };
  }

  const scores = finalized.map((r) => r.score);
  const sumScore = scores.reduce((acc, s) => acc + s, 0);
  const sumOutOf20 = finalized.reduce((acc, r) => acc + r.gradeOutOf20, 0);
  const passingCount = finalized.filter((r) => r.gradeOutOf20 >= 10 && r.status === 'submitted').length;

  return {
    totalStudents: finalized.length + inProgressCount,
    submittedCount,
    cheatingCount,
    inProgressCount,
    averageScore: Math.round((sumScore / finalized.length) * 10) / 10,
    averageOutOf20: Math.round((sumOutOf20 / finalized.length) * 10) / 10,
    highestScore: Math.max(...scores),
    lowestScore: Math.min(...scores),
    passRatePercentage: Math.round((passingCount / finalized.length) * 1000) / 10,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  // Neutralize CSV formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[;"\n\r,]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildScoreReportCsv(results: AttemptResult[]): string {
  const headers = [
    'Nom et Prenom',
    'Email',
    'Statut',
    'Score / 30',
    'Note / 20',
    'Pourcentage',
    'Sorties detectees',
    'Duree (min)',
    'Date soumission',
  ];

  const rows = results.map((r) => {
    const statusLabel =
      r.status === 'locked_cheating'
        ? 'Verrouille - Triche detectee'
        : r.status === 'submitted'
          ? 'Valide'
          : 'En cours';
    const durationMin = Math.round((r.durationSeconds / 60) * 10) / 10;
    return [
      r.studentName,
      r.studentEmail,
      statusLabel,
      `${r.score} / ${r.maxScore}`,
      r.gradeOutOf20.toFixed(1),
      `${r.percentage.toFixed(1)}%`,
      `${r.warningCount} / ${r.maxWarnings}`,
      durationMin.toFixed(1),
      r.submittedAt ?? '',
    ]
      .map(escapeCsvCell)
      .join(';');
  });

  return '\uFEFF' + [headers.map(escapeCsvCell).join(';'), ...rows].join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDurationFrench(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins} min ${String(secs).padStart(2, '0')} s`;
}

export function buildScoreReportEmail(params: {
  examTitle: string;
  results: AttemptResult[];
  inProgressCount?: number;
  generatedAtIso: string;
}): {
  subject: string;
  htmlBody: string;
  textBody: string;
  summary: CohortReportSummary;
} {
  const { examTitle, results, inProgressCount = 0, generatedAtIso } = params;
  const summary = buildCohortSummary(results, inProgressCount);
  const dateLabel = new Date(generatedAtIso).toLocaleString('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
  });

  const subject = `[ÉvalDB] Rapport des scores — ${examTitle} (${summary.submittedCount + summary.cheatingCount} copie${summary.submittedCount + summary.cheatingCount > 1 ? 's' : ''})`;

  const rowsHtml = results
    .map((r) => {
      const statusText =
        r.status === 'locked_cheating'
          ? 'Triche détectée (Verrouillé)'
          : r.status === 'submitted'
            ? 'Soumis'
            : 'En cours';
      const statusColor =
        r.status === 'locked_cheating'
          ? '#DC2626'
          : r.status === 'submitted'
            ? '#059669'
            : '#D97706';

      return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;font-weight:600;">${escapeHtml(r.studentName)}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;color:#475569;">${escapeHtml(r.studentEmail)}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:600;">${r.score} / ${r.maxScore}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.gradeOutOf20.toFixed(1)} / 20</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;text-align:center;">${r.warningCount} / ${r.maxWarnings}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;">${escapeHtml(formatDurationFrench(r.durationSeconds))}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;color:${statusColor};font-weight:600;">${statusText}</td>
        </tr>
      `;
    })
    .join('');

  const htmlBody = `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:860px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
    <div style="padding:24px 28px;border-bottom:1px solid #E2E8F0;background:#0F172A;color:#FFFFFF;">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94A3B8;">Rapport officiel des évaluations</p>
      <h1 style="margin:0;font-size:22px;font-weight:700;">${escapeHtml(examTitle)}</h1>
      <p style="margin:6px 0 0;font-size:13px;color:#CBD5E1;">Généré le ${escapeHtml(dateLabel)}</p>
    </div>
    <div style="padding:24px 28px;">
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
        <tr>
          <td style="padding:12px;border:1px solid #E2E8F0;width:25%;">
            <div style="font-size:12px;color:#64748B;">Copies finalisées</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px;">${summary.submittedCount + summary.cheatingCount}</div>
          </td>
          <td style="padding:12px;border:1px solid #E2E8F0;width:25%;">
            <div style="font-size:12px;color:#64748B;">Moyenne / 20</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px;">${summary.averageOutOf20.toFixed(1)} / 20</div>
          </td>
          <td style="padding:12px;border:1px solid #E2E8F0;width:25%;">
            <div style="font-size:12px;color:#64748B;">Taux de réussite</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px;">${summary.passRatePercentage.toFixed(1)} %</div>
          </td>
          <td style="padding:12px;border:1px solid #E2E8F0;width:25%;">
            <div style="font-size:12px;color:#64748B;">Alertes triche</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px;color:${summary.cheatingCount > 0 ? '#DC2626' : '#059669'};">${summary.cheatingCount}</div>
          </td>
        </tr>
      </table>

      <h2 style="margin:0 0 12px;font-size:16px;font-weight:600;">Détail des résultats par étudiant</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#F1F5F9;text-align:left;color:#334155;">
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;">Étudiant</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;">E-mail</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;text-align:right;">Score</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;text-align:right;">Note / 20</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;text-align:center;">Sorties</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;">Durée</th>
            <th style="padding:10px 12px;border-bottom:1px solid #CBD5E1;">Statut</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="7" style="padding:16px;text-align:center;color:#64748B;">Aucune copie enregistrée pour le moment.</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>
</body>
</html>`;

  const textLines = [
    `RAPPORT DES SCORES — ${examTitle}`,
    `Généré le : ${dateLabel}`,
    `--------------------------------------------------`,
    `Copies finalisées : ${summary.submittedCount + summary.cheatingCount}`,
    `Moyenne : ${summary.averageScore.toFixed(1)} / 30 (${summary.averageOutOf20.toFixed(1)} / 20)`,
    `Taux de réussite (>= 10/20) : ${summary.passRatePercentage.toFixed(1)} %`,
    `Cas de triche détectés : ${summary.cheatingCount}`,
    ``,
    `DÉTAIL PAR ÉTUDIANT :`,
    ...results.map(
      (r) =>
        `- ${r.studentName} (${r.studentEmail}) : ${r.score}/${r.maxScore} (${r.gradeOutOf20.toFixed(1)}/20) | Sorties: ${r.warningCount}/${r.maxWarnings} | Statut: ${r.status === 'locked_cheating' ? 'TRICHE DETECTEE' : r.status === 'submitted' ? 'VALIDE' : 'EN COURS'}`
    ),
  ];

  return {
    subject,
    htmlBody,
    textBody: textLines.join('\n'),
    summary,
  };
}
