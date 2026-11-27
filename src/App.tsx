import { useCallback, useEffect, useState } from 'react';
import { TopBar, type AppSection } from './components/TopBar';
import { StudentPortal } from './components/StudentPortal';
import { ExamWorkspace } from './components/ExamWorkspace';
import { StudentResultView } from './components/StudentResultView';
import { TeacherAuth } from './components/TeacherAuth';
import { TeacherDashboard } from './components/TeacherDashboard';
import type {
  AttemptResult,
  ExamSettings,
  StudentSessionPayload,
  TeacherProfile,
} from './shared/types';
import { apiRequest } from './utils/apiClient';

interface PublicExamResponse {
  exam: ExamSettings;
  questionCount: number;
  teacherBootstrapRequired: boolean;
}

export default function App() {
  const [section, setSection] = useState<AppSection>('student');
  const [publicInfo, setPublicInfo] = useState<PublicExamResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Student session state (token stored strictly in React memory)
  const [studentSession, setStudentSession] = useState<StudentSessionPayload | null>(null);
  const [studentResult, setStudentResult] = useState<AttemptResult | null>(null);

  // Teacher session state (token stored strictly in React memory)
  const [teacherToken, setTeacherToken] = useState<string | null>(null);
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);

  const fetchPublicInfo = useCallback(async () => {
    const res = await apiRequest<PublicExamResponse>('/api/exam/public-info');
    if (!res.ok || !res.data) {
      setLoadError(res.error || 'Impossible de charger les informations de l’examen.');
      return;
    }
    setPublicInfo(res.data);
    setLoadError(null);
  }, []);

  useEffect(() => {
    fetchPublicInfo();
  }, [fetchPublicInfo]);

  const isExamInProgress = Boolean(
    section === 'student' && studentSession && !studentResult && studentSession.attempt.status === 'in_progress'
  );

  const handleStudentSessionStarted = (payload: StudentSessionPayload) => {
    setStudentSession(payload);
    if (payload.result) {
      setStudentResult(payload.result);
    } else {
      setStudentResult(null);
    }
  };

  const handleExamFinished = (result: AttemptResult) => {
    setStudentResult(result);
    if (studentSession) {
      setStudentSession({
        ...studentSession,
        attempt: { ...studentSession.attempt, status: result.status },
        result,
      });
    }
  };

  const handleLogout = () => {
    if (section === 'teacher') {
      setTeacherToken(null);
      setTeacherProfile(null);
    } else {
      setStudentSession(null);
      setStudentResult(null);
    }
  };

  const authenticatedLabel =
    section === 'teacher' && teacherProfile
      ? teacherProfile.name
      : section === 'student' && studentSession
        ? studentSession.student.name
        : null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        activeSection={section}
        onNavigate={(next) => {
          if (!isExamInProgress) setSection(next);
        }}
        examLockedInProgress={isExamInProgress}
        authenticatedLabel={authenticatedLabel}
        onLogout={handleLogout}
      />

      {loadError && (
        <main className="mx-auto max-w-[900px] px-6 py-12">
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
            {loadError}
          </div>
        </main>
      )}

      {!loadError && !publicInfo && (
        <main className="mx-auto max-w-[1200px] px-6 py-12">
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="h-96 animate-pulse rounded-xl bg-slate-200 lg:col-span-7" />
            <div className="h-96 animate-pulse rounded-xl bg-slate-200 lg:col-span-5" />
          </div>
        </main>
      )}

      {publicInfo && section === 'student' && (
        <>
          {!studentSession && (
            <StudentPortal
              exam={publicInfo.exam}
              questionCount={publicInfo.questionCount}
              onSessionStarted={handleStudentSessionStarted}
            />
          )}

          {studentSession && !studentResult && studentSession.attempt.status === 'in_progress' && (
            <ExamWorkspace session={studentSession} onExamFinished={handleExamFinished} />
          )}

          {studentSession && studentResult && (
            <StudentResultView
              result={studentResult}
              examTitle={publicInfo.exam.title}
              onReturnHome={() => {
                setStudentSession(null);
                setStudentResult(null);
              }}
            />
          )}
        </>
      )}

      {publicInfo && section === 'teacher' && (
        <>
          {!teacherToken ? (
            <TeacherAuth
              bootstrapRequired={publicInfo.teacherBootstrapRequired}
              onAuthenticated={(token, profile) => {
                setTeacherToken(token);
                setTeacherProfile(profile);
                fetchPublicInfo();
              }}
            />
          ) : (
            <TeacherDashboard token={teacherToken} onSettingsUpdated={fetchPublicInfo} />
          )}
        </>
      )}
    </div>
  );
}
