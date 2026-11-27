import React, { useState } from 'react';
import { CheckCircle2, Lock, ShieldAlert, XCircle, AlertTriangle } from 'lucide-react';
import type { AttemptResult } from '../shared/types';
import { formatDurationFrench } from '../shared/examLogic';

interface StudentResultViewProps {
  result: AttemptResult;
  examTitle: string;
  onReturnHome: () => void;
}

export const StudentResultView: React.FC<StudentResultViewProps> = ({
  result,
  examTitle,
  onReturnHome,
}) => {
  const [filter, setFilter] = useState<'all' | 'correct' | 'incorrect'>('all');
  const isCheating = result.status === 'locked_cheating';
  const outcomes = result.questionOutcomes ?? [];

  const filteredOutcomes = outcomes.filter((item) => {
    if (filter === 'correct') return item.isCorrect;
    if (filter === 'incorrect') return !item.isCorrect;
    return true;
  });

  return (
    <main className="mx-auto max-w-[1100px] px-6 py-10">
      {/* Status Banner */}
      <section
        className={`rounded-xl border p-8 ${
          isCheating
            ? 'border-red-200 bg-red-50'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold">
              {isCheating ? (
                <>
                  <ShieldAlert className="h-4 w-4 text-red-700" aria-hidden="true" />
                  <span className="text-red-700">Questionnaire verrouillé · Triche détectée</span>
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span className="text-emerald-700">Copie soumise et verrouillée (tentative unique)</span>
                </>
              )}
            </div>

            <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
              {examTitle} — Résultats de {result.studentName}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{result.studentEmail}</p>
          </div>

          <div className="flex items-baseline gap-6 rounded-lg bg-slate-50 px-6 py-4">
            <div>
              <div className="text-xs font-medium text-slate-500">Score obtenu</div>
              <div
                data-testid="final-score"
                className={`mt-1 font-mono text-3xl font-bold tabular-nums ${
                  isCheating ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {result.score} <span className="text-lg font-medium text-slate-500">/ {result.maxScore}</span>
              </div>
            </div>
            <div className="h-10 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <div className="text-xs font-medium text-slate-500">Note / 20</div>
              <div className="mt-1 font-mono text-3xl font-bold text-blue-700 tabular-nums">
                {result.gradeOutOf20.toFixed(1)}
              </div>
            </div>
          </div>
        </div>

        {isCheating && (
          <div className="mt-6 rounded-lg bg-white p-4 text-sm text-red-900">
            <p className="font-semibold">
              Votre examen a été automatiquement arrêté après {result.warningCount} sortie(s) de la fenêtre
              autorisée.
            </p>
            <p className="mt-1 text-red-800">
              Un rapport détaillé incluant l’historique des incidents a été transmis à vos enseignants.
            </p>
          </div>
        )}

        {/* Metrics Strip */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-200 pt-6 sm:grid-cols-4">
          <div>
            <div className="text-xs text-slate-500">Taux de réussite</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {result.percentage.toFixed(1)} %
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Questions répondues</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {result.answeredCount} / {result.questionOutcomes?.length || result.maxScore}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Durée effective</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {formatDurationFrench(result.durationSeconds)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Sorties détectées</div>
            <div
              className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                result.warningCount > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {result.warningCount} / {result.maxWarnings}
            </div>
          </div>
        </div>
      </section>

      {/* Category Breakdown */}
      <section className="mt-8">
        <h2 className="font-display text-lg font-bold text-slate-900">Performance par thématique</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {result.categoryBreakdown.map((cat) => (
            <div key={cat.category} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">{cat.category}</span>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {cat.correct} / {cat.total}
                </span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-blue-700 transition-all"
                  style={{ width: `${cat.percentage}%` }}
                />
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">{cat.percentage} % de réussite</div>
            </div>
          ))}
        </div>
      </section>

      {/* Incident History (if any) */}
      {result.incidents.length > 0 && (
        <section className="mt-8 rounded-xl border border-amber-200 bg-white p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900">
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
            Journal des sorties détectées
          </h2>
          <ul className="mt-4 divide-y divide-slate-200 text-sm">
            {result.incidents.map((inc, i) => (
              <li key={inc.id ?? i} className="flex items-center justify-between py-2.5">
                <span className="text-slate-800">
                  Avertissement #{inc.warningNumber} — {inc.reason}
                </span>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {new Date(inc.occurredAt).toLocaleTimeString('fr-FR')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Detailed Question Outcomes */}
      {outcomes.length > 0 && (
        <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <h2 className="font-display text-lg font-bold text-slate-900">Détail des réponses</h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Toutes ({outcomes.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('correct')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === 'correct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Correctes ({outcomes.filter((o) => o.isCorrect).length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('incorrect')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === 'incorrect' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Incorrectes ({outcomes.filter((o) => !o.isCorrect).length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {filteredOutcomes.map((item) => (
              <div key={item.questionId} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-3xl">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Question {item.questionId}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{item.prompt}</p>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {item.isCorrect ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        <span className="text-emerald-700">Correct (+1 pt)</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-4 w-4 text-red-700" aria-hidden="true" />
                        <span className="text-red-700">Incorrect (0 pt)</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                  <span>
                    Votre réponse :{' '}
                    <strong className="font-mono text-slate-900">
                      {item.selectedOption ?? 'Aucune réponse'}
                    </strong>
                  </span>
                  {item.correctOption && (
                    <span>
                      Bonne réponse :{' '}
                      <strong className="font-mono text-emerald-700">{item.correctOption}</strong>
                    </span>
                  )}
                </div>
                {item.explanation && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.explanation}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mt-8 flex justify-end">
        <button
          type="button"
          onClick={onReturnHome}
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          Fermer ma session
        </button>
      </div>
    </main>
  );
};
