import React, { useState } from 'react';
import { Lock, UserCheck } from 'lucide-react';
import type { TeacherProfile } from '../shared/types';
import { apiRequest } from '../utils/apiClient';

interface TeacherAuthProps {
  bootstrapRequired: boolean;
  onAuthenticated: (token: string, teacher: TeacherProfile) => void;
}

export const TeacherAuth: React.FC<TeacherAuthProps> = ({
  bootstrapRequired,
  onAuthenticated,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(bootstrapRequired ? 's.lyaqini@usms.ma' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (bootstrapRequired) {
      if (!name.trim() || !email.trim() || password.length < 6) {
        setError('Veuillez renseigner votre nom, votre e-mail et un mot de passe d’au moins 6 caractères.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Les deux mots de passe ne correspondent pas.');
        return;
      }
    } else if (!password) {
      setError('Veuillez saisir votre mot de passe enseignant.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = bootstrapRequired ? '/api/teacher/bootstrap' : '/api/teacher/login';
      const body = bootstrapRequired
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password };

      const res = await apiRequest<{ token: string; teacher: TeacherProfile }>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.data) {
        setError(res.error || 'Échec de l’authentification.');
        return;
      }
      onAuthenticated(res.data.token, res.data.teacher);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-[540px] px-6 py-14">
      <section className="rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex items-center gap-2.5 text-blue-700">
          {bootstrapRequired ? (
            <UserCheck className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Lock className="h-5 w-5" aria-hidden="true" />
          )}
          <span className="text-xs font-semibold">
            {bootstrapRequired ? 'Configuration initiale sécurisée' : 'Espace Enseignant protégé'}
          </span>
        </div>

        <h1 className="mt-3 font-display text-2xl font-bold text-slate-900">
          {bootstrapRequired ? 'Créer le compte enseignant principal' : 'Connexion Enseignant'}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {bootstrapRequired
            ? 'Définissez votre mot de passe administrateur pour gérer les 30 QCM, consulter les scores et envoyer les rapports par e-mail.'
            : 'Connectez-vous pour suivre les copies en direct, vérifier les alertes anti-triche et diffuser les rapports de notes.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          {bootstrapRequired && (
            <div>
              <label htmlFor="teacher-name" className="block text-sm font-medium text-slate-800">
                Nom et prénom de l’enseignant
              </label>
              <input
                id="teacher-name"
                type="text"
                placeholder="Ex. Pr. S. Lyaqini"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
            </div>
          )}

          <div>
            <label htmlFor="teacher-email" className="block text-sm font-medium text-slate-800">
              Adresse e-mail enseignant
            </label>
            <input
              id="teacher-email"
              type="email"
              autoComplete="email"
              placeholder="enseignant@usms.ma"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
            />
          </div>

          <div>
            <label htmlFor="teacher-password" className="block text-sm font-medium text-slate-800">
              Mot de passe
            </label>
            <input
              id="teacher-password"
              type="password"
              autoComplete={bootstrapRequired ? 'new-password' : 'current-password'}
              placeholder="Minimum 6 caractères"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
            />
          </div>

          {bootstrapRequired && (
            <div>
              <label htmlFor="teacher-confirm" className="block text-sm font-medium text-slate-800">
                Confirmer le mot de passe
              </label>
              <input
                id="teacher-confirm"
                type="password"
                autoComplete="new-password"
                placeholder="Répétez le mot de passe"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              />
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
          >
            {submitting
              ? 'Traitement…'
              : bootstrapRequired
                ? 'Activer l’espace enseignant'
                : 'Se connecter'}
          </button>
        </form>
      </section>
    </main>
  );
};
