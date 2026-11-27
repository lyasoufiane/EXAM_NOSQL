import React from 'react';

export type AppSection = 'student' | 'teacher';

interface TopBarProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  examLockedInProgress: boolean;
  authenticatedLabel: string | null;
  onLogout: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSection,
  onNavigate,
  examLockedInProgress,
  authenticatedLabel,
  onLogout,
}) => {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-3.5 sm:gap-8 sm:px-6 sm:py-4">
        <button
          type="button"
          onClick={() => {
            if (!examLockedInProgress) onNavigate('student');
          }}
          disabled={examLockedInProgress}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 disabled:cursor-default"
        >
          ÉvalDB
        </button>

        {!examLockedInProgress ? (
          <nav aria-label="Navigation principale" className="flex items-center gap-4 text-sm font-medium sm:gap-6">
            <button
              type="button"
              onClick={() => onNavigate('student')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                activeSection === 'student'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Passer l’examen
            </button>
            <button
              type="button"
              onClick={() => onNavigate('teacher')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                activeSection === 'teacher'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Espace Enseignant
            </button>
          </nav>
        ) : (
          <div className="text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
            Session surveillée en cours
          </div>
        )}

        <div className="flex items-center gap-3 shrink-0">
          {authenticatedLabel ? (
            <button
              type="button"
              onClick={onLogout}
              disabled={examLockedInProgress}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 sm:px-4"
            >
              <span className="sm:hidden">Déconnexion</span>
              <span className="hidden sm:inline">Déconnexion ({authenticatedLabel})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate(activeSection === 'student' ? 'teacher' : 'student')}
              className="hidden sm:inline-flex rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              {activeSection === 'student' ? 'Accès Enseignant' : 'Portail Étudiant'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
