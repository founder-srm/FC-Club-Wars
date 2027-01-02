import type { EvaluationInput } from "./requests";
export type { EvaluationInput } from "./requests";

export const roles = ["ADMIN", "JUDGE", "REP", "STAFF"] as const;
export const approvalStatuses = ["PENDING", "APPROVED", "REJECTED"] as const;

export const staffPermissions = ["PAYMENTS", "ATTENDANCE", "JUDGING"] as const;
export type StaffPermission = (typeof staffPermissions)[number];

export type Role = (typeof roles)[number];
export type Approval = (typeof approvalStatuses)[number];
export type Day = 1 | 2;
export type PaymentStatus =
  "NOT_SUBMITTED" | "PENDING" | "VERIFIED" | "REJECTED";

export type Me = {
  id: string;
  name: string;
  role: Role;
  permissions?: StaffPermission[];
  teamId?: string;
  approvalStatus?: Approval;
  approvalReason?: string | null;
};

export type TeamSummary = {
  id: string;
  name: string;
  logoUrl: string | null;
  approvalStatus: Approval;
  paymentStatus: PaymentStatus;
  version: number;
};

export type Member = { id: string; name: string; version: number };
export type DayRoster = {
  day: Day;
  constant: Member[];
  variable: Member[];
  count: number;
  version: number;
  attendanceLocked: boolean;
};
export type TeamDetail = TeamSummary & {
  rosters: DayRoster[];
  constantsLocked: boolean;
  paymentReason: string | null;
};
export type Criterion = { id: string; name: string; maxScore: number };
export type Round = {
  id: string;
  name: string;
  order: number;
  isActive: boolean;
  incompleteCloseReason?: string | null;
  incompleteCloseMissingCount?: number | null;
  criteria: Criterion[];
  version: number;
};
export type Mark = {
  memberId: string;
  status: "PRESENT" | "ABSENT" | "UNMARKED";
};
export type Evaluation = {
  id: string;
  teamId: string;
  roundId: string;
  scores: EvaluationInput["scores"];
  version: number;
  updatedAt: string;
};
export type LeaderboardEntry = {
  name: string;
  logoUrl: string | null;
  rank: number;
  score: number;
};
export type Leaderboard = {
  public: boolean;
  entries: LeaderboardEntry[];
  updatedAt: string | null;
};
export type LeaderboardVisibility = Pick<Leaderboard, "public">;
export type LeaderboardLiveScope = "public" | "admin";
export type SealedLeaderboardSignal = {
  capability: string;
  expiresAt: number;
  queryFingerprint: string;
};
export type LeaderboardLiveConfig =
  | { enabled: false }
  | {
      enabled: true;
      url: string;
      sealed: SealedLeaderboardSignal;
    };
export type Payment = {
  id: string;
  teamId: string;
  teamName: string;
  status: Exclude<PaymentStatus, "NOT_SUBMITTED">;
  reason: string | null;
  version: number;
  createdAt: string;
  reviewedAt: string | null;
};
export type AttendanceTeam = {
  teamId: string;
  teamName: string;
  day: Day;
  version: number;
  members: (Pick<Member, "id" | "name"> & Mark)[];
};
export type Judge = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  isStaff?: boolean;
};
export type JudgeAssignment = { judgeId: string; teamId: string };

export type JudgeTeam = Pick<TeamSummary, "id" | "name" | "logoUrl">;
export type JudgeDashboard = {
  round: Round | null;
  teams: JudgeTeam[];
  evaluations: Evaluation[];
};
export type RegistrationResult = { teamId: string; approvalStatus: Approval };
export type LogoUploadResult = { logoUrl: string };
export type PaymentUploadResult = { paymentId: string; status: "PENDING" };
