import { z } from "zod";
import type * as Models from "./models";
import { approvalStatuses, roles, staffPermissions } from "./models";
import { daySchema as day, versionSchema as version } from "./validation";
import { DAILY_LIMIT, FIXED_MEMBERS, VARIABLE_LIMIT } from "./roster";

const id = z.string();
const approval = z.enum(approvalStatuses);
const paymentStatus = z.enum([
  "NOT_SUBMITTED",
  "PENDING",
  "VERIFIED",
  "REJECTED",
]);
const member = z.object({ id, name: z.string(), version });
const roster = z
  .object({
    day,
    constant: z
      .array(member)
      .refine((rows) => !rows.length || rows.length === FIXED_MEMBERS),
    variable: z.array(member).max(VARIABLE_LIMIT),
    count: z.number().int().min(0).max(DAILY_LIMIT),
    version,
    attendanceLocked: z.boolean(),
  })
  .refine(({ constant, variable, count }) => {
    const members = [...constant, ...variable];
    return (
      members.length === count &&
      new Set(members.map((m) => m.id)).size === count
    );
  });
const teamSummary = z.object({
  id,
  name: z.string(),
  logoUrl: z.string().nullable(),
  approvalStatus: approval,
  paymentStatus,
  version,
});
const teamDetail = teamSummary
  .extend({
    rosters: z.array(roster).length(2),
    constantsLocked: z.boolean(),
    paymentReason: z.string().nullable(),
  })
  .refine(({ rosters, constantsLocked, version }) => {
    const [first, second] = rosters;
    if (!first || !second || first.day === second.day) return false;
    const fixed = new Set(first.constant.map((m) => m.id));
    return (
      fixed.size === (constantsLocked ? FIXED_MEMBERS : 0) &&
      second.constant.length === fixed.size &&
      second.constant.every((m) => fixed.has(m.id)) &&
      rosters.every((row) => row.version === version)
    );
  });
const round = z.object({
  id,
  name: z.string(),
  order: z.number().int(),
  isActive: z.boolean(),
  incompleteCloseReason: z.string().nullable().optional(),
  incompleteCloseMissingCount: z.number().int().nullable().optional(),
  criteria: z.array(z.object({ id, name: z.string(), maxScore: z.number() })),
  version,
});
const evaluation = z.object({
  id,
  teamId: id,
  roundId: id,
  scores: z.array(z.object({ criterionId: id, score: z.number() })),
  version,
  updatedAt: z.string(),
});
const board = z.object({
  public: z.boolean(),
  updatedAt: z.string().nullable(),
  entries: z.array(
    z.object({
      name: z.string(),
      logoUrl: z.string().nullable(),
      rank: z.number().int().positive(),
      score: z.number().min(0).max(1000),
    }),
  ),
});
const payment = z.object({
  id,
  teamId: id,
  teamName: z.string(),
  status: paymentStatus.exclude(["NOT_SUBMITTED"]),
  reason: z.string().nullable(),
  version,
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
});
const attendance = z.object({
  teamId: id,
  teamName: z.string(),
  day,
  version,
  members: z
    .array(
      z.object({
        id,
        name: z.string(),
        memberId: id,
        status: z.enum(["PRESENT", "ABSENT", "UNMARKED"]),
      }),
    )
    .max(DAILY_LIMIT),
});
const judge = z.object({
  id,
  name: z.string(),
  email: z.string(),
  isActive: z.boolean(),
  isStaff: z.boolean().optional(),
});

const me = z.object({
  id,
  name: z.string(),
  role: z.enum(roles),
  permissions: z.array(z.enum(staffPermissions)).optional(),
  teamId: id.optional(),
  approvalStatus: approval.optional(),
  approvalReason: z.string().nullable().optional(),
});
const assignment = z.object({ judgeId: id, teamId: id });
const judgeTeam = teamSummary.pick({ id: true, name: true, logoUrl: true });
const judgeDashboard = z.object({
  round: round.nullable(),
  teams: z.array(judgeTeam),
  evaluations: z.array(evaluation),
});
const visibility = board.pick({ public: true });
const leaderboardLive = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(false) }),
  z.object({
    enabled: z.literal(true),
    url: z.string().min(1),
    sealed: z.object({
      capability: z.string().min(1),
      expiresAt: z.number().int().positive(),
      queryFingerprint: z.string().min(1),
    }),
  }),
]);
const registration = z.object({ teamId: id, approvalStatus: approval });
const logoUpload = z.object({ logoUrl: z.string() });
const paymentUpload = z.object({ paymentId: id, status: z.literal("PENDING") });

// Each endpoint binds its expected response schema explicitly, including mutations.
export const apiResponses = {
  me,
  member,
  roster,
  teamSummary,
  teamDetail,
  round,
  evaluation,
  board,
  payment,
  attendance,
  judge,
  assignment,
  judgeTeam,
  judgeDashboard,
  visibility,
  leaderboardLive,
  registration,
  logoUpload,
  paymentUpload,
  teams: z.array(teamSummary),
  rounds: z.array(round),
  activeRound: round.nullable(),
  payments: z.array(payment),
  attendanceList: z.array(attendance),
  judges: z.array(judge),
  assignments: z.array(assignment),
  judgeTeams: z.array(judgeTeam),
  evaluations: z.array(evaluation),
  empty: z.undefined(),
} satisfies { [K in keyof ResponseModels]: z.ZodType<ResponseModels[K]> };

type ResponseModels = {
  me: Models.Me;
  member: Models.Member;
  roster: Models.DayRoster;
  teamSummary: Models.TeamSummary;
  teamDetail: Models.TeamDetail;
  round: Models.Round;
  evaluation: Models.Evaluation;
  board: Models.Leaderboard;
  payment: Models.Payment;
  attendance: Models.AttendanceTeam;
  judge: Models.Judge;
  assignment: Models.JudgeAssignment;
  judgeTeam: Models.JudgeTeam;
  judgeDashboard: Models.JudgeDashboard;
  visibility: Models.LeaderboardVisibility;
  leaderboardLive: Models.LeaderboardLiveConfig;
  registration: Models.RegistrationResult;
  logoUpload: Models.LogoUploadResult;
  paymentUpload: Models.PaymentUploadResult;
  teams: Models.TeamSummary[];
  rounds: Models.Round[];
  activeRound: Models.Round | null;
  payments: Models.Payment[];
  attendanceList: Models.AttendanceTeam[];
  judges: Models.Judge[];
  assignments: Models.JudgeAssignment[];
  judgeTeams: Models.JudgeTeam[];
  evaluations: Models.Evaluation[];
  empty: undefined;
};

// Kept for existing low-level callers. Domain operations bind these same schemas
// directly and validate both reads and writes without a path lookup.
const schemas: Record<string, z.ZodType> = {
  "/api/me": apiResponses.me,
  "/api/teams/me": apiResponses.teamDetail,
  "/api/teams/me/roster": apiResponses.roster,
  "/api/admin/teams": apiResponses.teams,
  "/api/admin/payments": apiResponses.payments,
  "/api/admin/rounds": apiResponses.rounds,
  "/api/rounds/active": apiResponses.activeRound,
  "/api/admin/attendance": apiResponses.attendanceList,
  "/api/admin/judges": apiResponses.judges,
  "/api/admin/judge-assignments": apiResponses.assignments,
  "/api/judge/teams": apiResponses.judgeTeams,
  "/api/judge/evaluations": apiResponses.evaluations,
  "/api/judge/dashboard": apiResponses.judgeDashboard,
  "/api/leaderboard": apiResponses.board,
  "/api/admin/settings/leaderboard": apiResponses.visibility,
};

export function validApiRead(path: string, data: unknown) {
  const pathname = path.split("?")[0];
  const schema =
    schemas[pathname] ??
    (/^\/api\/admin\/teams\/[^/]+$/.test(pathname) ? teamDetail : undefined);
  return !schema || schema.safeParse(data).success;
}
