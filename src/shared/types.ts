export type QuestionCategory = 'SQL' | 'NoSQL' | 'MongoDB' | 'Neo4j';

export type OptionKey = 'A' | 'B' | 'C' | 'D';

export interface QuestionOption {
  key: OptionKey;
  text: string;
}

export interface QuestionWithKey {
  id: number;
  category: QuestionCategory;
  prompt: string;
  options: QuestionOption[];
  correctOption: OptionKey;
  explanation: string;
}

export interface PublicQuestion {
  id: number;
  category: QuestionCategory;
  prompt: string;
  options: QuestionOption[];
}

export type AttemptStatus = 'in_progress' | 'submitted' | 'locked_cheating';

export interface ExamSettings {
  id: number;
  title: string;
  subtitle: string;
  durationMinutes: number;
  maxWarnings: number;
  pointsPerQuestion: number;
  documentationAllowed: boolean;
  revealDetailedCorrection: boolean;
  autoEmailOnSubmit: boolean;
  examOpen: boolean;
}

export interface CategoryScore {
  category: QuestionCategory;
  correct: number;
  total: number;
  percentage: number;
}

export interface QuestionOutcome {
  questionId: number;
  category: QuestionCategory;
  prompt: string;
  selectedOption: OptionKey | null;
  correctOption?: OptionKey;
  isCorrect: boolean;
  explanation?: string;
}

export interface IncidentLog {
  id?: number;
  reason: string;
  warningNumber: number;
  occurredAt: string;
}

export interface AttemptResult {
  attemptId: number;
  studentCode: string;
  studentName: string;
  studentEmail: string;
  status: AttemptStatus;
  score: number;
  maxScore: number;
  gradeOutOf20: number;
  percentage: number;
  answeredCount: number;
  warningCount: number;
  maxWarnings: number;
  startedAt: string;
  submittedAt: string | null;
  durationSeconds: number;
  categoryBreakdown: CategoryScore[];
  questionOutcomes?: QuestionOutcome[];
  incidents: IncidentLog[];
}

export interface StudentSessionPayload {
  token: string;
  student: {
    code: string;
    name: string;
    email: string;
  };
  exam: ExamSettings;
  attempt: {
    id: number;
    status: AttemptStatus;
    startedAt: string;
    deadlineAt: string;
    warningCount: number;
    answers: Record<string, OptionKey>;
  };
  questions?: PublicQuestion[];
  result?: AttemptResult;
}

export interface TeacherProfile {
  id: number;
  name: string;
  email: string;
  isPrimary: boolean;
}

export interface TeacherRecipient {
  id: number;
  name: string;
  email: string;
  active: boolean;
  createdAt: string;
}

export interface EmailDispatchLog {
  id: number;
  subject: string;
  recipients: string[];
  status: 'sent' | 'archived_outbox' | 'failed';
  studentCount: number;
  htmlBody: string;
  textBody: string;
  csvContent: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface CohortReportSummary {
  totalStudents: number;
  submittedCount: number;
  cheatingCount: number;
  inProgressCount: number;
  averageScore: number;
  averageOutOf20: number;
  highestScore: number;
  lowestScore: number;
  passRatePercentage: number;
}
