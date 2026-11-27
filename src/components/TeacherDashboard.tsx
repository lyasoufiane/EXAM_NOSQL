import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  Unlock,
} from 'lucide-react';
import { buildScoreReportCsv, formatDurationFrench } from '../shared/examLogic';
import type {
  AttemptResult,
  CohortReportSummary,
  EmailDispatchLog,
  ExamSettings,
  OptionKey,
  QuestionCategory,
  QuestionWithKey,
  TeacherProfile,
  TeacherRecipient,
} from '../shared/types';
import { apiRequest } from '../utils/apiClient';

interface ExamSettingsWithCode extends ExamSettings {
  accessCode?: string;
}

interface DashboardPayload {
  teacher: TeacherProfile;
  settings: ExamSettingsWithCode;
  questions: QuestionWithKey[];
  results: AttemptResult[];
  summary: CohortReportSummary;
  recipients: TeacherRecipient[];
  emailLogs: EmailDispatchLog[];
  smtpConfigured: boolean;
}

interface TeacherDashboardProps {
  token: string;
  onSettingsUpdated: () => void;
}

type TeacherTab = 'results' | 'emails' | 'questions' | 'settings';

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({ token, onSettingsUpdated }) => {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TeacherTab>('results');

  // Results filters & inspect modals
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'locked_cheating' | 'in_progress'>('all');
  const [selectedAttempt, setSelectedAttempt] = useState<AttemptResult | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<AttemptResult | null>(null);

  // Email recipients & dispatch state
  const [newRecipName, setNewRecipName] = useState('');
  const [newRecipEmail, setNewRecipEmail] = useState('');
  const [sendingReport, setSendingReport] = useState(false);
  const [emailStatusBanner, setEmailStatusBanner] = useState<string | null>(null);
  const [previewLog, setPreviewLog] = useState<EmailDispatchLog | null>(null);

  // Questions filter & add form
  const [questionCategoryFilter, setQuestionCategoryFilter] = useState<'ALL' | QuestionCategory>('ALL');
  const [showAddQuestion, setShowAddQuestion] = useState(false);
  const [newQCategory, setNewQCategory] = useState<QuestionCategory>('SQL');
  const [newQPrompt, setNewQPrompt] = useState('');
  const [newQOptA, setNewQOptA] = useState('');
  const [newQOptB, setNewQOptB] = useState('');
  const [newQOptC, setNewQOptC] = useState('');
  const [newQOptD, setNewQOptD] = useState('');
  const [newQCorrect, setNewQCorrect] = useState<OptionKey>('A');
  const [newQExplanation, setNewQExplanation] = useState('');

  // Settings form state
  const [settingsForm, setSettingsForm] = useState<ExamSettingsWithCode | null>(null);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setError(null);
    try {
      const res = await apiRequest<DashboardPayload>('/api/teacher/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok || !res.data) {
        setError(res.error || 'Impossible de charger les données.');
        return;
      }
      setData(res.data);
      setSettingsForm(res.data.settings);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const filteredResults = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.results.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.studentEmail.toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, statusFilter]);

  const filteredQuestions = useMemo(() => {
    if (!data) return [];
    if (questionCategoryFilter === 'ALL') return data.questions;
    return data.questions.filter((q) => q.category === questionCategoryFilter);
  }, [data, questionCategoryFilter]);

  const handleDownloadCsv = (csvContent: string, filename = 'rapport_scores_qcm.csv') => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSendReport = async () => {
    setSendingReport(true);
    setEmailStatusBanner(null);
    try {
      const res = await apiRequest<{ log: EmailDispatchLog }>('/api/teacher/reports/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.data?.log) {
        setEmailStatusBanner(res.error || 'Erreur lors de la génération du rapport.');
        return;
      }
      const log = res.data.log;
      if (log.status === 'sent') {
        setEmailStatusBanner(
          `Rapport détaillé envoyé par e-mail à ${log.recipients.length} enseignant(s) (${log.recipients.join(', ')}).`
        );
      } else if (log.status === 'archived_outbox') {
        setEmailStatusBanner(
          `Rapport détaillé généré et archivé pour ${log.recipients.length} enseignant(s). Configurez les variables SMTP_* pour l’envoi automatique direct.`
        );
      } else {
        setEmailStatusBanner(`Échec d’envoi : ${log.errorMessage ?? 'vérifiez la configuration.'}`);
      }
      await loadDashboard();
    } finally {
      setSendingReport(false);
    }
  };

  const handleAddRecipient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRecipName.trim() || !newRecipEmail.trim()) return;
    const res = await apiRequest('/api/teacher/recipients', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name: newRecipName.trim(), email: newRecipEmail.trim() }),
    });
    if (res.ok) {
      setNewRecipName('');
      setNewRecipEmail('');
      await loadDashboard();
    } else {
      setEmailStatusBanner(res.error || 'Impossible d’ajouter cet enseignant.');
    }
  };

  const handleToggleRecipient = async (rec: TeacherRecipient) => {
    await apiRequest(`/api/teacher/recipients/${rec.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ active: !rec.active }),
    });
    await loadDashboard();
  };

  const handleDeleteRecipient = async (id: number) => {
    await apiRequest(`/api/teacher/recipients/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    await loadDashboard();
  };

  const handleConfirmUnlockAttempt = async () => {
    if (!unlockTarget) return;
    await apiRequest(`/api/teacher/attempts/${unlockTarget.attemptId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    setUnlockTarget(null);
    await loadDashboard();
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest('/api/teacher/questions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        category: newQCategory,
        prompt: newQPrompt.trim(),
        options: [
          { key: 'A', text: newQOptA.trim() },
          { key: 'B', text: newQOptB.trim() },
          { key: 'C', text: newQOptC.trim() },
          { key: 'D', text: newQOptD.trim() },
        ],
        correctOption: newQCorrect,
        explanation: newQExplanation.trim(),
      }),
    });
    if (res.ok) {
      setShowAddQuestion(false);
      setNewQPrompt('');
      setNewQOptA('');
      setNewQOptB('');
      setNewQOptC('');
      setNewQOptD('');
      setNewQExplanation('');
      await loadDashboard();
      onSettingsUpdated();
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSettingsSavedMsg(null);
    const res = await apiRequest('/api/teacher/settings', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(settingsForm),
    });
    if (res.ok) {
      setSettingsSavedMsg('Paramètres enregistrés avec succès.');
      await loadDashboard();
      onSettingsUpdated();
    }
  };

  if (loading) {
    return (
      <main className="mx-auto max-w-[1280px] px-6 py-12">
        <div className="space-y-4">
          <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
          <div className="grid grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-xl bg-slate-200" />
            ))}
          </div>
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="mx-auto max-w-[1280px] px-6 py-12">
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
          {error ?? 'Données indisponibles.'}
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Console Enseignant</span>
            <span aria-hidden="true">·</span>
            <span>{data.teacher.email}</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">{data.settings.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Actualiser</span>
          </button>
          <button
            type="button"
            onClick={() => handleDownloadCsv(buildScoreReportCsv(data.results))}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Exporter CSV</span>
          </button>
          <button
            type="button"
            onClick={handleSendReport}
            disabled={sendingReport}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{sendingReport ? 'Envoi en cours…' : 'Envoyer le rapport par e-mail'}</span>
          </button>
        </div>
      </div>

      {emailStatusBanner && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950"
        >
          {emailStatusBanner}
        </div>
      )}

      {/* 4-Column Summary Strip */}
      <section className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Copies enregistrées</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {data.summary.submittedCount + data.summary.cheatingCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {data.summary.inProgressCount} en cours actuellement
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Moyenne générale</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {data.summary.averageOutOf20.toFixed(1)} <span className="text-sm font-normal text-slate-500">/ 20</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Soit {data.summary.averageScore.toFixed(1)} / {data.questions.length} pts
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Taux de réussite (≥ 10/20)</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {data.summary.passRatePercentage.toFixed(1)} %
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Max : {data.summary.highestScore} · Min : {data.summary.lowestScore}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Alertes triche (verrouillages)</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              data.summary.cheatingCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {data.summary.cheatingCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Seuil : {data.settings.maxWarnings} sorties max
          </div>
        </div>
      </section>

      {/* Section Navigation Tabs */}
      <div className="mt-8 flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('results')}
          className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'results' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Résultats & Copies ({data.results.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('emails')}
          className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'emails' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          E-mails Enseignants ({data.recipients.filter((r) => r.active).length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('questions')}
          className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'questions' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Banque de QCM ({data.questions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'settings' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Paramètres d’examen
        </button>
      </div>

      {/* TAB 1: RESULTS TABLE */}
      {activeTab === 'results' && (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 p-5">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                placeholder="Rechercher nom ou e-mail…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Rechercher un étudiant"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'Tous' },
                  { id: 'submitted', label: 'Validés' },
                  { id: 'locked_cheating', label: 'Triche' },
                  { id: 'in_progress', label: 'En cours' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredResults.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-slate-900">Aucune copie trouvée</p>
              <p className="mt-1 text-xs text-slate-500">
                Les résultats apparaîtront automatiquement dès qu’un étudiant démarrera ou terminera le contrôle.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="px-5 py-3">Étudiant</th>
                    <th className="px-5 py-3 text-right">Score</th>
                    <th className="px-5 py-3 text-right">Note / 20</th>
                    <th className="px-5 py-3 text-center">Sorties</th>
                    <th className="px-5 py-3">Durée</th>
                    <th className="px-5 py-3">Statut</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredResults.map((r) => (
                    <tr key={r.attemptId} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900">{r.studentName}</div>
                        <div className="text-xs text-slate-500">{r.studentEmail}</div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {r.score} / {r.maxScore}
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold text-blue-700 tabular-nums">
                        {r.gradeOutOf20.toFixed(1)}
                      </td>
                      <td className="px-5 py-3 text-center font-mono text-xs tabular-nums">
                        <span className={r.warningCount > 0 ? 'font-bold text-red-700' : 'text-slate-600'}>
                          {r.warningCount} / {r.maxWarnings}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-600 tabular-nums">
                        {formatDurationFrench(r.durationSeconds)}
                      </td>
                      <td className="px-5 py-3 text-xs font-semibold">
                        {r.status === 'locked_cheating' ? (
                          <span className="inline-flex items-center gap-1 text-red-700">
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Triche détectée</span>
                          </span>
                        ) : r.status === 'submitted' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Validé & Verrouillé</span>
                          </span>
                        ) : (
                          <span className="text-amber-700">En cours</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedAttempt(r)}
                            aria-label={`Inspecter la copie de ${r.studentName}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Détails</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setUnlockTarget(r)}
                            aria-label={`Réinitialiser la tentative de ${r.studentName}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700"
                          >
                            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Déverrouiller</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: TEACHER EMAIL RECIPIENTS & DISPATCH LOGS */}
      {activeTab === 'emails' && (
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Liste des enseignants destinataires
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Chaque enseignant actif reçoit automatiquement le rapport détaillé des scores et le fichier CSV.
            </p>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              État du serveur mail :{' '}
              <strong className={data.smtpConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                {data.smtpConfigured
                  ? 'SMTP configuré (envoi réel actif)'
                  : 'Mode archive locale (ajoutez SMTP_HOST / SMTP_USER / SMTP_PASS pour l’envoi automatique)'}
              </strong>
            </div>

            <form onSubmit={handleAddRecipient} className="mt-5 space-y-3">
              <div>
                <label htmlFor="recip-name" className="block text-xs font-medium text-slate-700">
                  Nom de l’enseignant
                </label>
                <input
                  id="recip-name"
                  type="text"
                  placeholder="Ex. Pr. Nadia Mansouri"
                  value={newRecipName}
                  onChange={(e) => setNewRecipName(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="recip-email" className="block text-xs font-medium text-slate-700">
                  Adresse e-mail
                </label>
                <input
                  id="recip-email"
                  type="email"
                  placeholder="n.mansouri@usms.ma"
                  value={newRecipEmail}
                  onChange={(e) => setNewRecipEmail(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ajouter cet enseignant</span>
              </button>
            </form>

            <ul className="mt-6 divide-y divide-slate-200 border-t border-slate-200">
              {data.recipients.map((rec) => (
                <li key={rec.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900">{rec.name}</div>
                    <div className="truncate text-xs text-slate-500">{rec.email}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleRecipient(rec)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                        rec.active
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-slate-50 text-slate-500'
                      }`}
                    >
                      {rec.active ? 'Actif' : 'Inactif'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRecipient(rec.id)}
                      aria-label={`Supprimer ${rec.email}`}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Historique des rapports générés
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Consultez l’aperçu HTML complet, téléchargez le CSV ou ouvrez dans votre messagerie locale.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSendReport}
                disabled={sendingReport}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                Générer & envoyer maintenant
              </button>
            </div>

            {data.emailLogs.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Aucun rapport généré pour le moment. Cliquez sur « Générer & envoyer maintenant ».
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {data.emailLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-slate-900">{log.subject}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>{new Date(log.createdAt).toLocaleString('fr-FR')}</span>
                        <span aria-hidden="true">·</span>
                        <span>Destinataires : {log.recipients.join(', ')}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            log.status === 'sent'
                              ? 'text-emerald-700'
                              : log.status === 'archived_outbox'
                                ? 'text-blue-700'
                                : 'text-red-700'
                          }`}
                        >
                          {log.status === 'sent'
                            ? 'Envoyé par SMTP'
                            : log.status === 'archived_outbox'
                              ? 'Archivé (aperçu prêt)'
                              : 'Échec'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewLog(log)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Aperçu e-mail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadCsv(log.csvContent, `rapport_${log.id}.csv`)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        CSV
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: QUESTION BANK */}
      {activeTab === 'questions' && (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['ALL', 'SQL', 'NoSQL', 'MongoDB', 'Neo4j'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setQuestionCategoryFilter(cat)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    questionCategoryFilter === cat
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat === 'ALL' ? `Toutes (${data.questions.length})` : cat}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAddQuestion((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ajouter une question</span>
            </button>
          </div>

          {showAddQuestion && (
            <form onSubmit={handleAddQuestion} className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-q-cat" className="block text-xs font-medium text-slate-700">
                    Module
                  </label>
                  <select
                    id="new-q-cat"
                    value={newQCategory}
                    onChange={(e) => setNewQCategory(e.target.value as QuestionCategory)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="SQL">SQL</option>
                    <option value="NoSQL">NoSQL</option>
                    <option value="MongoDB">MongoDB</option>
                    <option value="Neo4j">Neo4j</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="new-q-correct" className="block text-xs font-medium text-slate-700">
                    Bonne réponse
                  </label>
                  <select
                    id="new-q-correct"
                    value={newQCorrect}
                    onChange={(e) => setNewQCorrect(e.target.value as OptionKey)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="A">Option A</option>
                    <option value="B">Option B</option>
                    <option value="C">Option C</option>
                    <option value="D">Option D</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="new-q-prompt" className="block text-xs font-medium text-slate-700">
                  Énoncé de la question
                </label>
                <input
                  id="new-q-prompt"
                  type="text"
                  required
                  value={newQPrompt}
                  onChange={(e) => setNewQPrompt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Choix A"
                  required
                  value={newQOptA}
                  onChange={(e) => setNewQOptA(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Choix B"
                  required
                  value={newQOptB}
                  onChange={(e) => setNewQOptB(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Choix C"
                  required
                  value={newQOptC}
                  onChange={(e) => setNewQOptC(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Choix D"
                  required
                  value={newQOptD}
                  onChange={(e) => setNewQOptD(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="new-q-expl" className="block text-xs font-medium text-slate-700">
                  Explication pédagogique (optionnelle)
                </label>
                <input
                  id="new-q-expl"
                  type="text"
                  value={newQExplanation}
                  onChange={(e) => setNewQExplanation(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddQuestion(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  Enregistrer la question
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-200">
            {filteredQuestions.map((q) => (
              <div key={q.id} className="py-4">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-blue-700">{q.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Question {q.id}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-emerald-700">Réponse : {q.correctOption}</span>
                </div>
                <p className="mt-1 text-sm font-semibold text-slate-900">{q.prompt}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {q.options.map((opt) => (
                    <div
                      key={opt.key}
                      className={`rounded-md border px-3 py-1.5 text-xs ${
                        opt.key === q.correctOption
                          ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span className="font-mono">{opt.key}.</span> {opt.text}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 4: EXAM SETTINGS */}
      {activeTab === 'settings' && settingsForm && (
        <section className="mt-6 max-w-2xl rounded-xl border border-slate-200 bg-white p-7">
          <div className="flex items-center gap-2 text-slate-900">
            <Settings className="h-5 w-5 text-blue-700" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold">Configuration du contrôle</h2>
          </div>

          <form onSubmit={handleSaveSettings} className="mt-6 space-y-5">
            <div>
              <label htmlFor="cfg-title" className="block text-sm font-medium text-slate-800">
                Titre de l’examen
              </label>
              <input
                id="cfg-title"
                type="text"
                value={settingsForm.title}
                onChange={(e) => setSettingsForm({ ...settingsForm, title: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cfg-duration" className="block text-sm font-medium text-slate-800">
                  Durée (minutes)
                </label>
                <input
                  id="cfg-duration"
                  type="number"
                  min={5}
                  max={240}
                  value={settingsForm.durationMinutes}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, durationMinutes: Number(e.target.value) || 90 })
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="cfg-warnings" className="block text-sm font-medium text-slate-800">
                  Sorties max avant triche
                </label>
                <input
                  id="cfg-warnings"
                  type="number"
                  min={1}
                  max={10}
                  value={settingsForm.maxWarnings}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, maxWarnings: Number(e.target.value) || 3 })
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-mono text-sm"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4 text-sm">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={settingsForm.examOpen}
                  onChange={(e) => setSettingsForm({ ...settingsForm, examOpen: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span className="font-medium text-slate-800">Examen ouvert aux nouvelles connexions étudiantes</span>
              </label>

              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={settingsForm.revealDetailedCorrection}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, revealDetailedCorrection: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span className="font-medium text-slate-800">
                  Afficher la correction détaillée instantanément aux étudiants après soumission
                </span>
              </label>

              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={settingsForm.autoEmailOnSubmit}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, autoEmailOnSubmit: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span className="font-medium text-slate-800">
                  Générer et envoyer le rapport de notes aux enseignants dès qu’un étudiant termine
                </span>
              </label>
            </div>

            {settingsSavedMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
                {settingsSavedMsg}
              </div>
            )}

            <button
              type="submit"
              className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
            >
              Enregistrer les paramètres
            </button>
          </form>
        </section>
      )}

      {/* Attempt Detail Modal */}
      {selectedAttempt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Détails de ${selectedAttempt.studentName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-7 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {selectedAttempt.studentName}
                </h3>
                <p className="text-xs text-slate-500">{selectedAttempt.studentEmail}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAttempt(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Fermer
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Score</div>
                <div className="font-mono font-bold">
                  {selectedAttempt.score} / {selectedAttempt.maxScore}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Note / 20</div>
                <div className="font-mono font-bold text-blue-700">
                  {selectedAttempt.gradeOutOf20.toFixed(1)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Sorties détectées</div>
                <div className="font-mono font-bold text-red-700">
                  {selectedAttempt.warningCount} / {selectedAttempt.maxWarnings}
                </div>
              </div>
            </div>

            {selectedAttempt.incidents.length > 0 && (
              <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4">
                <h4 className="text-xs font-bold text-red-900">Incidents anti-triche enregistrés</h4>
                <ul className="mt-2 space-y-1 text-xs text-red-800">
                  {selectedAttempt.incidents.map((inc, idx) => (
                    <li key={idx}>
                      #{inc.warningNumber} · {inc.reason} ({new Date(inc.occurredAt).toLocaleTimeString('fr-FR')})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {selectedAttempt.categoryBreakdown.map((c) => (
                <div key={c.category} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="font-semibold text-slate-700">{c.category}</div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-900">
                    {c.correct} / {c.total}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Email HTML Preview Modal */}
      {previewLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Aperçu du rapport e-mail"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">{previewLog.subject}</h3>
                <p className="text-xs text-slate-500">À : {previewLog.recipients.join(', ')}</p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`mailto:${encodeURIComponent(previewLog.recipients.join(','))}?subject=${encodeURIComponent(previewLog.subject)}&body=${encodeURIComponent(previewLog.textBody.slice(0, 1800))}`}
                  className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Ouvrir dans la messagerie
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewLog(null)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Fermer
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <iframe
                title="Aperçu HTML du rapport"
                srcDoc={previewLog.htmlBody}
                sandbox=""
                className="h-[520px] w-full rounded-lg border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}

      {/* Unlock Confirmation Modal */}
      {unlockTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmer le déverrouillage"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Réinitialiser la tentative de {unlockTarget.studentName} ?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Cette action supprime la copie verrouillée de <strong>{unlockTarget.studentEmail}</strong> et
              autorise cet étudiant à repasser le contrôle une nouvelle fois.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setUnlockTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmUnlockAttempt}
                className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800"
              >
                Confirmer la réinitialisation
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
