import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize2,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { AttemptResult, OptionKey, StudentSessionPayload } from '../shared/types';
import { apiRequest } from '../utils/apiClient';

interface ExamWorkspaceProps {
  session: StudentSessionPayload;
  onExamFinished: (result: AttemptResult) => void;
}

export const ExamWorkspace: React.FC<ExamWorkspaceProps> = ({ session, onExamFinished }) => {
  const questions = session.questions ?? [];
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, OptionKey>>(session.attempt.answers ?? {});
  const [warningCount, setWarningCount] = useState(session.attempt.warningCount ?? 0);
  const [exitAlert, setExitAlert] = useState<{
    warningNumber: number;
    remaining: number;
    reason: string;
  } | null>(null);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(() => {
    const diff = Math.floor((new Date(session.attempt.deadlineAt).getTime() - Date.now()) / 1000);
    return Math.max(0, diff);
  });

  const isFinishedRef = useRef(false);
  const lastIncidentAtRef = useRef<number>(0);
  const mountedAtRef = useRef<number>(Date.now());
  const answersRef = useRef(answers);
  answersRef.current = answers;

  const submitExam = useCallback(
    async (isAutoTimeout = false) => {
      if (isFinishedRef.current) return;
      isFinishedRef.current = true;
      setSubmitting(true);
      try {
        const res = await apiRequest<{ result?: AttemptResult; error?: string }>('/api/student/submit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({
            answers: answersRef.current,
            autoTimeout: isAutoTimeout,
          }),
        });
        if (res.data?.result) {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          }
          onExamFinished(res.data.result);
        } else {
          isFinishedRef.current = false;
          setSaveError(res.error || 'Erreur lors de la soumission.');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [onExamFinished, session.token]
  );

  // Countdown timer
  useEffect(() => {
    const interval = window.setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(session.attempt.deadlineAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
      if (remaining === 0 && !isFinishedRef.current) {
        submitExam(true);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [session.attempt.deadlineAt, submitExam]);

  const recordExitIncident = useCallback(
    async (reason: string) => {
      if (isFinishedRef.current) return;
      const now = Date.now();
      // Ignore initial mount settling (< 800ms) and debounce duplicate blur/visibility fires within 1200ms
      if (now - mountedAtRef.current < 800 || now - lastIncidentAtRef.current < 1200) {
        return;
      }
      lastIncidentAtRef.current = now;

      const res = await apiRequest<{
        locked?: boolean;
        result?: AttemptResult;
        warningCount?: number;
        remainingBeforeLock?: number;
      }>('/api/student/incident', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ reason }),
      });
      if (res.ok && res.data) {
        if (res.data.locked && res.data.result) {
          isFinishedRef.current = true;
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          }
          onExamFinished(res.data.result);
          return;
        }
        if (typeof res.data.warningCount === 'number') {
          setWarningCount(res.data.warningCount);
          setExitAlert({
            warningNumber: res.data.warningCount,
            remaining: res.data.remainingBeforeLock ?? Math.max(0, session.exam.maxWarnings - res.data.warningCount),
            reason,
          });
        }
      } else {
        // Fallback client warning if network is momentarily interrupted
        setExitAlert((prev) => ({
          warningNumber: (prev?.warningNumber ?? warningCount) + 1,
          remaining: Math.max(0, session.exam.maxWarnings - ((prev?.warningNumber ?? warningCount) + 1)),
          reason,
        }));
      }
    },
    [onExamFinished, session.exam.maxWarnings, session.token, warningCount]
  );

  // Anti-cheat event listeners (tab switch, window blur, fullscreen exit, unload)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        recordExitIncident('Changement d’onglet ou masquage de la fenêtre');
      }
    };

    const handleWindowBlur = () => {
      recordExitIncident('Sortie de la fenêtre de l’examen');
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isFinishedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [recordExitIncident]);

  const handleSelectOption = async (questionId: number, option: OptionKey) => {
    const currentSelection = answers[String(questionId)];
    const nextOption = currentSelection === option ? null : option;

    setAnswers((prev) => {
      const updated = { ...prev };
      if (nextOption === null) {
        delete updated[String(questionId)];
      } else {
        updated[String(questionId)] = nextOption;
      }
      return updated;
    });
    setSaveError(null);

    const res = await apiRequest<{ result?: AttemptResult }>('/api/student/answer', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({ questionId, option: nextOption }),
    });
    if (res.status === 423 && res.data?.result) {
      isFinishedRef.current = true;
      onExamFinished(res.data.result);
    } else if (!res.ok) {
      setSaveError('Sauvegarde temporairement hors ligne — vos réponses seront renvoyées à la soumission.');
    }
  };

  const handleRequestFullscreen = () => {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const currentQuestion = questions[currentIndex];
  const answeredCount = useMemo(() => Object.keys(answers).length, [answers]);

  const formattedTime = useMemo(() => {
    const hrs = Math.floor(secondsLeft / 3600);
    const mins = Math.floor((secondsLeft % 3600) / 60);
    const secs = secondsLeft % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, [secondsLeft]);

  if (!currentQuestion) {
    return null;
  }

  const selectedOption = answers[String(currentQuestion.id)] ?? null;
  const isTimeCritical = secondsLeft <= 300;

  return (
    <main
      className="mx-auto max-w-[1280px] px-6 py-8 select-none"
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Exam Telemetry Strip */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-slate-900">{session.student.name}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-xs text-slate-600">{session.student.email}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-slate-600 tabular-nums">
            Répondu : <strong className="text-slate-900">{answeredCount} / {questions.length}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <div
            data-testid="warning-counter"
            className={`flex items-center gap-2 text-sm font-medium tabular-nums ${
              warningCount > 0 ? 'text-red-700' : 'text-slate-700'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Sorties détectées : <strong>{warningCount} / {session.exam.maxWarnings}</strong>
            </span>
          </div>

          <div
            data-testid="exam-timer"
            className={`flex items-center gap-2 font-mono text-base font-semibold tabular-nums ${
              isTimeCritical ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{formattedTime}</span>
          </div>

          <button
            type="button"
            onClick={handleRequestFullscreen}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Plein écran</span>
          </button>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {saveError}
        </div>
      )}

      {/* 2-Zone Active Exam Workspace */}
      <div className="grid items-start gap-8 lg:grid-cols-12">
        {/* Main Question Stage */}
        <section
          aria-labelledby="question-heading"
          className="rounded-xl border border-slate-200 bg-white p-8 lg:col-span-8"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <span className="font-semibold text-blue-700">{currentQuestion.category}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Question {currentIndex + 1} sur {questions.length}
              </span>
              <span aria-hidden="true">·</span>
              <span>1 point · Choix unique</span>
            </div>

            {selectedOption && (
              <span className="text-xs font-medium text-emerald-700">
                Réponse sélectionnée : {selectedOption}
              </span>
            )}
          </div>

          <h1
            id="question-heading"
            className="mt-6 font-display text-xl font-bold leading-snug text-slate-900 text-balance"
          >
            {currentQuestion.prompt}
          </h1>

          <div className="mt-6 space-y-3" role="radiogroup" aria-label={`Choix pour la question ${currentIndex + 1}`}>
            {currentQuestion.options.map((opt) => {
              const isSelected = selectedOption === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectOption(currentQuestion.id, opt.key)}
                  className={`flex w-full items-center justify-between gap-4 rounded-lg border px-5 py-4 text-left transition-colors ${
                    isSelected
                      ? 'border-blue-700 bg-blue-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-4">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border font-mono text-xs font-semibold ${
                        isSelected
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {opt.key}
                    </span>
                    <span className="text-base font-medium">{opt.text}</span>
                  </span>

                  {isSelected && <Check className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          <div className="mt-8 flex items-center justify-between border-t border-slate-200 pt-6">
            <button
              type="button"
              onClick={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
              disabled={currentIndex === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Précédente</span>
            </button>

            <div className="flex items-center gap-3">
              {currentIndex < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIndex((idx) => Math.min(questions.length - 1, idx + 1))}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <span>Suivante</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowConfirmSubmit(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Terminer l’examen</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Question Navigator & Submit Deck */}
        <aside className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
          <h2 className="font-display text-base font-bold text-slate-900">Grille de navigation</h2>
          <p className="mt-1 text-xs text-slate-500">
            Cliquez sur un numéro pour accéder directement à la question.
          </p>

          <div className="mt-4 grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isAnswered = Boolean(answers[String(q.id)]);
              const isCurrent = idx === currentIndex;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  aria-label={`Question ${idx + 1} (${q.category})${isAnswered ? ', répondue' : ', sans réponse'}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`flex h-10 items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors ${
                    isCurrent
                      ? 'border-blue-700 bg-blue-700 text-white'
                      : isAnswered
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 text-xs text-slate-600">
            <span>Répondues : <strong className="tabular-nums text-slate-900">{answeredCount}</strong></span>
            <span>Restantes : <strong className="tabular-nums text-slate-900">{questions.length - answeredCount}</strong></span>
          </div>

          <button
            type="button"
            onClick={() => setShowConfirmSubmit(true)}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>Terminer et verrouiller</span>
          </button>
        </aside>
      </div>

      {/* Anti-Cheat Exit Warning Modal */}
      {exitAlert && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="cheat-warning-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-red-300 bg-white p-8 shadow-xl">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="h-7 w-7 shrink-0" aria-hidden="true" />
              <h2 id="cheat-warning-title" className="font-display text-xl font-bold text-slate-900">
                Sortie de l’examen détectée !
              </h2>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-700">
              Vous avez quitté la fenêtre du questionnaire (<strong>{exitAlert.reason}</strong>).{' '}
              <strong>Revenez immédiatement à l’examen.</strong>
            </p>

            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <p className="font-semibold tabular-nums">
                Avertissement enregistré : {exitAlert.warningNumber} / {session.exam.maxWarnings}
              </p>
              <p className="mt-1">
                {exitAlert.remaining === 1
                  ? 'Attention : la prochaine sortie verrouillera immédiatement votre examen et sera considérée comme triche.'
                  : `Il ne vous reste que ${exitAlert.remaining} avertissement(s) avant que votre copie soit verrouillée pour triche.`}
              </p>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setExitAlert(null);
                  handleRequestFullscreen();
                }}
                className="rounded-lg bg-red-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-800"
              >
                Revenir à l’examen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submission Confirmation Dialog */}
      {showConfirmSubmit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-submit-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-xl">
            <h2 id="confirm-submit-title" className="font-display text-lg font-bold text-slate-900">
              Confirmer la remise définitive ?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Vous avez répondu à <strong className="tabular-nums">{answeredCount}</strong> question(s) sur{' '}
              <strong className="tabular-nums">{questions.length}</strong>. Une fois validé, le questionnaire
              sera <strong>verrouillé</strong> (tentative unique) et votre note s’affichera immédiatement.
            </p>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowConfirmSubmit(false)}
                disabled={submitting}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => submitExam(false)}
                disabled={submitting}
                className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {submitting ? 'Validation…' : 'Valider et verrouiller'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
