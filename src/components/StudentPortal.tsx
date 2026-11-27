import React, { useState } from 'react';
import { Lock, ShieldAlert, Clock, CheckCircle2, ArrowRight } from 'lucide-react';
import type { ExamSettings, StudentSessionPayload } from '../shared/types';
import { apiRequest } from '../utils/apiClient';

interface StudentPortalProps {
  exam: ExamSettings;
  questionCount: number;
  onSessionStarted: (payload: StudentSessionPayload) => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  exam,
  questionCount,
  onSessionStarted,
}) => {
  const [studentName, setStudentName] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!studentName.trim() || !studentEmail.trim()) {
      setError('Veuillez saisir votre nom complet et votre adresse e-mail.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await apiRequest<StudentSessionPayload>('/api/student/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: studentName.trim(),
          studentEmail: studentEmail.trim(),
        }),
      });
      if (!response.ok || !response.data) {
        setError(response.error || 'Impossible de démarrer la session d’examen.');
        return;
      }
      onSessionStarted(response.data);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-[1200px] px-6 py-10">
      <div className="grid items-stretch gap-8 lg:grid-cols-12">
        {/* Left Briefing Zone */}
        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-8 lg:col-span-7">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <span>Contrôle officiel QCM</span>
              <span aria-hidden="true">·</span>
              <span>{exam.examOpen ? 'Session ouverte' : 'Session fermée'}</span>
            </div>

            <h1 className="mt-3 font-display text-3xl font-bold tracking-[-0.01em] text-slate-900 text-balance">
              {exam.title}
            </h1>
            <p className="mt-2 text-base text-slate-600">{exam.subtitle}</p>

            {/* Exam Specifications Table */}
            <div className="mt-8 border-t border-slate-200">
              <dl className="divide-y divide-slate-200 text-sm">
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-slate-600">Nombre de questions</dt>
                  <dd className="text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {questionCount} QCM (SQL, NoSQL, MongoDB, Neo4j)
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-slate-600">Durée autorisée</dt>
                  <dd className="text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {exam.durationMinutes} minutes
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-slate-600">Barème</dt>
                  <dd className="text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {exam.pointsPerQuestion} point par bonne réponse (/ {questionCount * exam.pointsPerQuestion})
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-slate-600">Documentation</dt>
                  <dd className="text-right font-semibold text-slate-900">
                    {exam.documentationAllowed ? 'Autorisée' : 'Non autorisée'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-slate-600">Réponse multiple</dt>
                  <dd className="text-right font-semibold text-slate-900">Considérée incorrecte (1 choix max)</dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Anti-Cheat & Single Attempt Rules */}
          <div className="mt-8 border-t border-slate-200 pt-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
              Règlement de surveillance et tentative unique
            </h2>
            <ul className="mt-3 space-y-2.5 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <span>
                  <strong>Tentative unique :</strong> dès que vous validez ou terminez le contrôle, votre
                  questionnaire est définitivement verrouillé et votre note s’affiche instantanément.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <span>
                  <strong>Sortie de l’examen interdite :</strong> changer d’onglet, réduire le navigateur ou
                  quitter la fenêtre déclenche un avertissement immédiat. Au bout de{' '}
                  <strong className="tabular-nums">{exam.maxWarnings} sorties</strong>, l’épreuve est
                  verrouillée et signalée comme triche.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <span>
                  <strong>Sauvegarde continue :</strong> chaque réponse est enregistrée en temps réel sur le
                  serveur.
                </span>
              </li>
            </ul>
          </div>
        </section>

        {/* Right Student Auth Zone */}
        <section className="flex flex-col justify-center rounded-xl border border-slate-200 bg-white p-8 lg:col-span-5">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              Identification de l’étudiant
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Saisissez simplement votre nom complet et votre adresse e-mail pour accéder directement au
              questionnaire, sans code d’accès ni CNE.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="student-name" className="block text-sm font-medium text-slate-800">
                Nom et prénom
              </label>
              <input
                id="student-name"
                name="studentName"
                type="text"
                autoComplete="name"
                placeholder="Ex. Salma El Amrani"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
            </div>

            <div>
              <label htmlFor="student-email" className="block text-sm font-medium text-slate-800">
                Adresse e-mail
              </label>
              <input
                id="student-email"
                name="studentEmail"
                type="email"
                autoComplete="email"
                placeholder="prenom.nom@usms.ma"
                value={studentEmail}
                onChange={(e) => setStudentEmail(e.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span>{submitting ? 'Connexion en cours…' : 'Démarrer l’examen'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>

          <p className="mt-5 text-xs text-slate-500">
            La tentative unique est associée à votre adresse e-mail. Si vous avez déjà soumis cet examen, la
            connexion affichera directement vos résultats verrouillés.
          </p>
        </section>
      </div>
    </main>
  );
};
