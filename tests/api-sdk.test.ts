import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { clubWarsApi as api, ClientApiError } from "../src/lib/api";
import type {
  AttendanceTeam,
  DayRoster,
  Evaluation,
  Judge,
  JudgeDashboard,
  Leaderboard,
  Member,
  Payment,
  Round,
  TeamDetail,
  TeamSummary,
} from "../src/contracts/models";
import type {
  ActivationInput,
  AddVariableInput,
  ApprovalInput,
  AttendanceInput,
  ConstantInput,
  EvaluationInput,
  PaymentReviewInput,
  RegistrationInput,
  ReplaceVariableInput,
  RoundCreateInput,
  RoundUpdateInput,
} from "../src/contracts/requests";
import type {
  AdminNotification,
  Notification,
  NotificationCreateInput,
} from "../src/contracts/notifications";
import type { AuditEvent } from "../src/contracts/audit";

const teamId = "00000000-0000-4000-8000-000000000001";
const memberId = "00000000-0000-4000-8000-000000000002";
const roundId = "00000000-0000-4000-8000-000000000003";
const criterionId = "00000000-0000-4000-8000-000000000004";
const paymentId = "00000000-0000-4000-8000-000000000005";
const judgeId = "neon/user with space?";
const now = "2027-01-01T10:00:00.000Z";
const tag = '"synthetic-etag"';
const recoveryRequest = { email: "recovery-fixture@example.invalid" };
const recoveryReset = {
  token: "synthetic-reset-token",
  newPassword: "synthetic-password",
};
const representative = {
  representativeId: "fixture-representative",
  version: 4,
};
const notice: Notification = {
  id: memberId,
  kind: "DEADLINE",
  title: "Fixture deadline",
  message: "A synthetic event deadline.",
  publishAt: now,
  deadlineAt: "2027-01-02T10:00:00.000Z",
  readAt: null,
};
const adminNotice: AdminNotification = {
  id: notice.id,
  kind: notice.kind,
  title: notice.title,
  message: notice.message,
  publishAt: notice.publishAt,
  deadlineAt: notice.deadlineAt,
  audience: "REP",
  teamId: null,
  createdBy: "fixture-admin",
  createdAt: now,
};
const noticeInput: NotificationCreateInput = {
  kind: "DEADLINE",
  audience: "REP",
  title: notice.title,
  message: notice.message,
  publishAt: notice.publishAt,
  deadlineAt: adminNotice.deadlineAt!,
};
const auditEntry: AuditEvent = {
  id: roundId,
  actorId: "fixture-admin",
  actorRole: "ADMIN",
  action: "UPDATE",
  resource: "teams",
  resourceId: teamId,
  before: { approval_status: "PENDING", version: 1 },
  after: { approval_status: "APPROVED", version: 2 },
  transactionId: "123",
  createdAt: now,
};
const member: Member = { id: memberId, name: "Member", version: 2 };
const roster: DayRoster = {
  day: 1,
  constant: [],
  variable: [member],
  count: 1,
  version: 3,
  attendanceLocked: false,
};
const team: TeamSummary = {
  id: teamId,
  name: "Fixture Club",
  approvalStatus: "APPROVED",
  logoUrl: null,
  paymentStatus: "PENDING",
  version: 3,
};
const detail: TeamDetail = {
  ...team,
  rosters: [roster, { ...roster, day: 2 }],
  constantsLocked: false,
  paymentReason: null,
};
const round: Round = {
  id: roundId,
  name: "Round",
  order: 1,
  isActive: true,
  version: 2,
  criteria: [{ id: criterionId, name: "Accuracy", maxScore: 10 }],
};
const evaluation: Evaluation = {
  id: memberId,
  teamId,
  roundId,
  scores: [{ criterionId, score: 8.5 }],
  version: 2,
  updatedAt: now,
};
const payment: Payment = {
  id: paymentId,
  teamId,
  teamName: team.name,
  status: "VERIFIED",
  reason: null,
  version: 2,
  createdAt: now,
  reviewedAt: now,
};
const attendance: AttendanceTeam = {
  teamId,
  teamName: team.name,
  day: 1,
  version: 3,
  members: [{ id: memberId, memberId, name: member.name, status: "PRESENT" }],
};
const judge: Judge = {
  id: judgeId,
  name: "Judge",
  email: "judge@example.invalid",
  isActive: true,
};
const assignedTeam = { id: team.id, name: team.name, logoUrl: team.logoUrl };
const dashboard: JudgeDashboard = {
  round,
  teams: [assignedTeam],
  evaluations: [evaluation],
};
const board: Leaderboard = {
  public: true,
  entries: [{ name: team.name, logoUrl: null, rank: 1, score: 850 }],
  updatedAt: now,
};
const assignments = [{ teamId, judgeId }];
const registration: RegistrationInput = {
  clubName: "Fixture Club",
  repName: "Rep",
  email: "rep@example.invalid",
  password: "fixture-only",
};
const rename = { name: "Fixture Updated", version: 2 };
const approve: ApprovalInput = {
  status: "APPROVED",
  version: 1,
  reason: "Verified",
};
const constants: ConstantInput = {
  members: ["A", "B", "C", "D"].map((name) => ({ name })),
  version: 2,
};
const add: AddVariableInput = {
  day: 1,
  member: { name: "Variable" },
  version: 3,
};
const replace: ReplaceVariableInput = {
  replacement: { existingMemberId: memberId },
  version: 3,
};
const review: PaymentReviewInput = { status: "VERIFIED", version: 1 };
const createRound: RoundCreateInput = {
  name: "Round",
  order: 1,
  criteria: [{ name: "Accuracy", maxScore: 10 }],
};
const editRound: RoundUpdateInput = { name: "Round edited", version: 2 };
const activate: ActivationInput = { version: 1, expectedActive: null };
const deactivate: ActivationInput = {
  version: 2,
  expectedActive: { id: roundId, version: 2 },
};
const marks: AttendanceInput = {
  teamId,
  day: 1,
  version: 3,
  marks: [{ memberId, status: "PRESENT" }],
};
const scores: EvaluationInput = {
  scores: [{ criterionId, score: 8.5 }],
  version: 1,
};
const adminTeam = `/api/admin/teams/${teamId}`;
const adminRound = `/api/admin/rounds/${roundId}`;
const adminPayment = `/api/admin/payments/${paymentId}`;
const me = {
  id: "rep",
  name: "Rep",
  role: "REP",
  teamId,
  approvalStatus: "APPROVED",
};

type OperationCase = {
  path: string;
  method?: string;
  body?: unknown;
  data: unknown;
  execute: () => Promise<unknown>;
};
const delegatedStaff = {
  id: "fixture-staff",
  name: "Synthetic Staff",
  email: "staff@example.invalid",
  permissions: ["PAYMENTS"] as const,
  version: 1,
  isActive: true,
};
const staffProvision = {
  userId: delegatedStaff.id,
  permissions: ["PAYMENTS" as const],
};
const staffEdit = {
  permissions: ["ATTENDANCE" as const],
  isActive: true,
  version: 1,
};
const completion = {
  roundId,
  requiredCount: 1,
  completedCount: 0,
  missingCount: 1,
  missing: [
    { teamId, teamName: team.name, judgeId: null, reason: "UNASSIGNED" },
  ],
  nextOffset: null,
};
const jsonOperations: OperationCase[] = [
  {
    path: "/api/admin/staff",
    data: [delegatedStaff],
    execute: () => api.admin.staff.list().get(),
  },
  {
    path: "/api/admin/staff",
    method: "POST",
    body: staffProvision,
    data: delegatedStaff,
    execute: () => api.admin.staff.provision(staffProvision),
  },
  {
    path: "/api/admin/staff/fixture-staff",
    method: "PATCH",
    body: staffEdit,
    data: { ...delegatedStaff, ...staffEdit, version: 2 },
    execute: () => api.admin.staff.update(delegatedStaff.id, staffEdit),
  },
  {
    path: `${adminRound}/completion`,
    data: completion,
    execute: () => api.admin.rounds.completion(roundId).get(),
  },
  { path: "/api/me", data: me, execute: () => api.me().get() },
  {
    path: "/api/registration",
    method: "POST",
    body: registration,
    data: { teamId, approvalStatus: "PENDING" },
    execute: () => api.register(registration),
  },
  {
    path: "/api/teams/me",
    data: detail,
    execute: () => api.team.detail().get(),
  },
  {
    path: "/api/teams/me",
    method: "PATCH",
    body: rename,
    data: team,
    execute: () => api.team.update(rename),
  },
  {
    path: "/api/teams/me/roster?day=1",
    data: roster,
    execute: () => api.team.roster.day(1).get(),
  },
  {
    path: "/api/teams/me/roster/constant",
    method: "PUT",
    body: constants,
    data: detail,
    execute: () => api.team.roster.setConstants(constants),
  },
  {
    path: "/api/teams/me/roster/variable",
    method: "POST",
    body: add,
    data: roster,
    execute: () => api.team.roster.addVariable(add),
  },
  {
    path: `/api/teams/me/roster/variable/${memberId}?day=1`,
    method: "PATCH",
    body: replace,
    data: roster,
    execute: () => api.team.roster.replaceVariable(memberId, 1, replace),
  },
  {
    path: `/api/teams/me/roster/variable/${memberId}?day=2&version=3`,
    method: "DELETE",
    data: roster,
    execute: () => api.team.roster.removeVariable(memberId, 2, 3),
  },
  {
    path: "/api/admin/teams?approvalStatus=APPROVED&limit=10&offset=0",
    data: [team],
    execute: () =>
      api.admin.teams
        .list({ limit: 10, offset: 0, approvalStatus: "APPROVED" })
        .get(),
  },
  {
    path: "/api/admin/teams",
    method: "POST",
    body: { name: team.name, representativeId: "rep" },
    data: team,
    execute: () =>
      api.admin.teams.create({ name: team.name, representativeId: "rep" }),
  },
  {
    path: adminTeam,
    data: detail,
    execute: () => api.admin.teams.detail(teamId).get(),
  },
  {
    path: adminTeam,
    method: "PATCH",
    body: rename,
    data: team,
    execute: () => api.admin.teams.update(teamId, rename),
  },
  {
    path: `${adminTeam}?version=3`,
    method: "DELETE",
    data: undefined,
    execute: () => api.admin.teams.archive(teamId, 3),
  },
  {
    path: `${adminTeam}/approval`,
    method: "PATCH",
    body: approve,
    data: team,
    execute: () => api.admin.teams.reviewApproval(teamId, approve),
  },
  {
    path: `${adminTeam}/members/${memberId}`,
    method: "PATCH",
    body: rename,
    data: member,
    execute: () => api.admin.teams.updateMember(teamId, memberId, rename),
  },
  {
    path: `${adminTeam}/roster/constant`,
    method: "PUT",
    body: constants,
    data: detail,
    execute: () => api.admin.teams.roster(teamId).setConstants(constants),
  },
  {
    path: `${adminTeam}/roster/variable`,
    method: "POST",
    body: add,
    data: roster,
    execute: () => api.admin.teams.roster(teamId).addVariable(add),
  },
  {
    path: `${adminTeam}/roster/variable/${memberId}?day=1`,
    method: "PATCH",
    body: replace,
    data: roster,
    execute: () =>
      api.admin.teams.roster(teamId).replaceVariable(memberId, 1, replace),
  },
  {
    path: `${adminTeam}/roster/variable/${memberId}?day=2&version=3`,
    method: "DELETE",
    data: roster,
    execute: () =>
      api.admin.teams.roster(teamId).removeVariable(memberId, 2, 3),
  },
  {
    path: "/api/admin/payments?status=VERIFIED",
    data: [payment],
    execute: () => api.admin.payments.list({ status: "VERIFIED" }).get(),
  },
  {
    path: adminPayment,
    method: "PATCH",
    body: review,
    data: payment,
    execute: () => api.admin.payments.review(paymentId, review),
  },
  {
    path: "/api/admin/rounds",
    data: [round],
    execute: () => api.admin.rounds.list().get(),
  },
  {
    path: "/api/admin/rounds",
    method: "POST",
    body: createRound,
    data: round,
    execute: () => api.admin.rounds.create(createRound),
  },
  {
    path: adminRound,
    method: "PATCH",
    body: editRound,
    data: round,
    execute: () => api.admin.rounds.update(roundId, editRound),
  },
  {
    path: adminRound,
    method: "DELETE",
    data: undefined,
    execute: () => api.admin.rounds.remove(roundId),
  },
  {
    path: `${adminRound}/activate`,
    method: "POST",
    body: activate,
    data: round,
    execute: () => api.admin.rounds.activate(roundId, activate),
  },
  {
    path: `${adminRound}/deactivate`,
    method: "POST",
    body: deactivate,
    data: { ...round, isActive: false },
    execute: () => api.admin.rounds.deactivate(roundId, deactivate),
  },
  {
    path: `/api/admin/attendance?day=1&teamId=${teamId}`,
    data: [attendance],
    execute: () => api.admin.attendance.list({ day: 1, teamId }).get(),
  },
  {
    path: "/api/admin/attendance",
    method: "PUT",
    body: marks,
    data: attendance,
    execute: () => api.admin.attendance.mark(marks),
  },
  {
    path: "/api/admin/judges",
    data: [judge],
    execute: () => api.admin.judges.list().get(),
  },
  {
    path: "/api/admin/judges",
    method: "POST",
    body: { userId: judgeId },
    data: judge,
    execute: () => api.admin.judges.provision({ userId: judgeId }),
  },
  {
    path: "/api/admin/judges/neon%2Fuser%20with%20space%3F",
    method: "DELETE",
    data: undefined,
    execute: () => api.admin.judges.revoke(judgeId),
  },
  {
    path: "/api/admin/judge-assignments",
    data: assignments,
    execute: () => api.admin.assignments.list().get(),
  },
  {
    path: "/api/admin/judge-assignments",
    method: "PUT",
    body: { assignments },
    data: assignments,
    execute: async () => {
      const result = await api.admin.assignments.replace({ assignments }, tag);
      assert.equal(result.etag, tag);
      return result.data;
    },
  },
  {
    path: "/api/judge/dashboard",
    data: dashboard,
    execute: () => api.judge.dashboard().get(),
  },
  {
    path: "/api/judge/teams",
    data: [assignedTeam],
    execute: () => api.judge.teams().get(),
  },
  {
    path: `/api/judge/evaluations?roundId=${roundId}`,
    data: [evaluation],
    execute: () => api.judge.evaluations(roundId).get(),
  },
  {
    path: `/api/judge/evaluations/${teamId}/${roundId}`,
    method: "PUT",
    body: scores,
    data: evaluation,
    execute: () => api.judge.submit(teamId, roundId, scores),
  },
  {
    path: "/api/rounds/active",
    data: null,
    execute: () => api.rounds.active().get(),
  },
  {
    path: "/api/leaderboard",
    data: board,
    execute: () => api.leaderboard.standings().get(),
  },
  {
    path: "/api/leaderboard/live",
    method: "POST",
    body: { scope: "public" },
    data: {
      enabled: true,
      url: "wss://realtime.example.invalid/",
      sealed: {
        capability: "synthetic-capability",
        expiresAt: 1800000000000,
        queryFingerprint: "synthetic-fingerprint",
      },
    },
    execute: () => api.leaderboard.live({ scope: "public" }),
  },
  {
    path: "/api/admin/settings/leaderboard",
    data: { public: false },
    execute: () => api.admin.leaderboard.visibility().get(),
  },
  {
    path: "/api/admin/settings/leaderboard",
    method: "PATCH",
    body: { public: true },
    data: { public: true },
    execute: () => api.admin.leaderboard.setVisibility({ public: true }),
  },
  {
    path: "/api/account/password-recovery/request",
    method: "POST",
    body: recoveryRequest,
    data: { accepted: true },
    execute: () => api.recovery.requestPasswordReset(recoveryRequest),
  },
  {
    path: "/api/account/password-recovery/reset",
    method: "POST",
    body: recoveryReset,
    data: { reset: true },
    execute: () => api.recovery.resetPassword(recoveryReset),
  },
  {
    path: `/api/admin/teams/${teamId}/representative`,
    data: representative,
    execute: () => api.recovery.representative(teamId).get(),
  },
  {
    path: `/api/admin/teams/${teamId}/representative`,
    method: "PATCH",
    body: { representativeId: representative.representativeId, version: 3 },
    data: representative,
    execute: () =>
      api.recovery.reassignRepresentative(teamId, {
        representativeId: representative.representativeId,
        version: 3,
      }),
  },
  {
    path: "/api/notifications?limit=10&offset=0",
    data: [notice],
    execute: () => api.notifications.list({ limit: 10, offset: 0 }).get(),
  },
  {
    path: `/api/notifications/${memberId}/read`,
    method: "PUT",
    data: { id: memberId, readAt: now },
    execute: () => api.notifications.markRead(memberId),
  },
  {
    path: "/api/admin/notifications",
    data: [adminNotice],
    execute: () => api.admin.notifications.list().get(),
  },
  {
    path: "/api/admin/notifications",
    method: "POST",
    body: noticeInput,
    data: adminNotice,
    execute: () => api.admin.notifications.create(noticeInput),
  },
  {
    path: `/api/admin/audit?action=UPDATE&limit=5&resource=teams&resourceId=${teamId}`,
    data: [auditEntry],
    execute: () =>
      api.audit
        .list({
          resource: "teams",
          resourceId: teamId,
          action: "UPDATE",
          limit: 5,
        })
        .get(),
  },
];

const uploads = [
  {
    path: "/api/teams/me/logo",
    data: { logoUrl: `/api/teams/${teamId}/logo?v=fixture` },
    execute: api.team.uploadLogo,
  },
  {
    path: "/api/teams/me/payment",
    data: { paymentId, status: "PENDING" },
    execute: api.team.uploadPayment,
  },
];
const downloads = [
  {
    url: `/api/teams/${teamId}/logo?v=fixture`,
    mediaType: "image/webp",
    resource: api.team.logo(teamId, "fixture"),
  },
  {
    url: `${adminPayment}/evidence`,
    mediaType: "image/webp",
    resource: api.admin.payments.evidence(paymentId),
  },
  {
    url: `/api/admin/attendance/export?day=1&teamId=${teamId}`,
    mediaType: "text/csv",
    resource: api.admin.attendance.exportCsv({ day: 1, teamId }),
  },
];

test("domain functions serialize every application JSON endpoint and validate its contract", async (t) => {
  for (const operation of jsonOperations) {
    let calls = 0;
    t.mock.method(
      globalThis,
      "fetch",
      async (path: string, init: RequestInit) => {
        calls++;
        assert.equal(path, operation.path);
        assert.equal(init.method ?? "GET", operation.method ?? "GET");
        assert.equal(init.credentials, "same-origin");
        assert.equal(init.cache, "no-store");
        const headers = new Headers(init.headers);
        assert.equal(
          headers.get("content-type"),
          operation.body === undefined ? null : "application/json",
        );
        assert.deepEqual(
          init.body === undefined ? undefined : JSON.parse(String(init.body)),
          operation.body,
        );
        if (
          operation.path === "/api/admin/judge-assignments" &&
          operation.method === "PUT"
        )
          assert.equal(headers.get("if-match"), tag);
        return operation.data === undefined
          ? new Response(null, { status: 204 })
          : Response.json({ data: operation.data }, { headers: { ETag: tag } });
      },
    );
    try {
      assert.deepEqual(
        await operation.execute(),
        operation.data,
        `${operation.method ?? "GET"} ${operation.path}`,
      );
      assert.equal(calls, 1);
    } finally {
      t.mock.restoreAll();
    }
  }
});

test("uploads create exactly one multipart file with a browser-generated boundary; binary resources preserve streaming", async (t) => {
  const file = new File(["synthetic-image"], "fixture.png", {
    type: "image/png",
  });
  for (const upload of uploads) {
    t.mock.method(
      globalThis,
      "fetch",
      async (path: string, init: RequestInit) => {
        assert.equal(path, upload.path);
        assert.equal(init.method, "POST");
        assert.equal(new Headers(init.headers).has("content-type"), false);
        assert.ok(init.body instanceof FormData);
        assert.deepEqual([...init.body.keys()], ["file"]);
        const actual = init.body.get("file");
        assert.ok(actual instanceof File);
        assert.equal(actual.name, file.name);
        assert.equal(await actual.text(), await file.text());
        return Response.json({ data: upload.data });
      },
    );
    try {
      assert.deepEqual(await upload.execute(file), upload.data);
    } finally {
      t.mock.restoreAll();
    }
  }
  for (const download of downloads) {
    assert.equal(download.resource.url, download.url);
    t.mock.method(
      globalThis,
      "fetch",
      async (path: string, init: RequestInit) => {
        assert.equal(path, download.url);
        assert.equal(init.credentials, "same-origin");
        return new Response("synthetic-file", {
          headers: {
            "Content-Type": `${download.mediaType}; charset=utf-8`,
            "Content-Disposition": "attachment; filename=fixture",
          },
        });
      },
    );
    try {
      const response = await download.resource.fetch();
      assert.ok(response.body);
      assert.equal(
        response.headers.get("content-disposition"),
        "attachment; filename=fixture",
      );
      assert.equal(await response.text(), "synthetic-file");
    } finally {
      t.mock.restoreAll();
    }
  }
});

test("SDK pagination keeps filters, query identity, metadata and cancellation", async (t) => {
  const paths: string[] = [];
  const controller = new AbortController();
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      paths.push(path);
      assert.ok(init.signal);
      return Response.json(
        { data: [team] },
        {
          headers:
            paths.length === 1 ? { "X-Next-Offset": "1", ETag: tag } : {},
        },
      );
    },
  );
  const all = await api.admin.teams
    .list({ approvalStatus: "APPROVED" })
    .fetch({ signal: controller.signal });
  assert.deepEqual(paths, [
    "/api/admin/teams?approvalStatus=APPROVED",
    "/api/admin/teams?approvalStatus=APPROVED&offset=1",
  ]);
  assert.deepEqual(all, { data: [team, team], etag: tag, nextOffset: null });
  paths.length = 0;
  const first = await api.admin.teams.list({ limit: 1, offset: 0 }).fetch();
  assert.equal(first.nextOffset, 1);
  assert.equal(first.etag, tag);
  assert.equal(paths.length, 1);
  assert.equal(
    api.admin.teams.list({ offset: 0, limit: 1 }).key,
    api.admin.teams.list({ limit: 1, offset: 0 }).key,
  );
  t.mock.restoreAll();
  const cancelled = new AbortController();
  t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) =>
        init.signal!.addEventListener(
          "abort",
          () => reject(init.signal!.reason),
          { once: true },
        ),
      );
    },
  );
  const waiting = api.me().get({ signal: cancelled.signal });
  cancelled.abort();
  await assert.rejects(waiting, { name: "AbortError" });
});

test("conditional leaderboard handles 304 and keeps privacy failures distinct", async (t) => {
  const responses = [
    new Response(null, { status: 304, headers: { ETag: tag } }),
    Response.json({ data: board }, { headers: { ETag: '"new"' } }),
    Response.json(
      {
        error: {
          code: "LEADERBOARD_PRIVATE",
          message: "Private",
          requestId: "fixture",
        },
      },
      { status: 403 },
    ),
  ];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/leaderboard");
      assert.equal(new Headers(init.headers).get("if-none-match"), tag);
      return responses.shift()!;
    },
  );
  assert.deepEqual(await api.leaderboard.ifChanged(tag), {
    notModified: true,
    etag: tag,
  });
  assert.deepEqual(await api.leaderboard.ifChanged(tag), {
    notModified: false,
    data: board,
    etag: '"new"',
    nextOffset: null,
  });
  await assert.rejects(
    api.leaderboard.ifChanged(tag),
    (error) =>
      error instanceof ClientApiError &&
      error.status === 403 &&
      error.code === "LEADERBOARD_PRIVATE" &&
      error.requestId === "fixture",
  );
});

test("SDK validates mutation successes, preserves typed errors, and rejects unexpected binary media", async (t) => {
  const responses = [
    Response.json({ data: { id: teamId } }),
    new Response(null, { status: 204 }),
    Response.json(
      {
        error: {
          code: "VERSION_CONFLICT",
          message: "Reload",
          fieldErrors: { version: "Stale" },
          requestId: "fixture-id",
        },
      },
      { status: 409 },
    ),
    Response.json({ data: "unexpected file" }),
    Response.json(
      { error: { code: "FORBIDDEN", message: "Private evidence" } },
      { status: 403 },
    ),
    Response.json({ data: [team] }, { headers: { "X-Next-Offset": "5" } }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);
  const invalid = (error: unknown) =>
    error instanceof ClientApiError &&
    error.status === 502 &&
    error.code === "INVALID_RESPONSE";
  await assert.rejects(api.admin.teams.update(teamId, rename), invalid);
  await assert.rejects(api.team.detail().get(), invalid);
  await assert.rejects(
    api.judge.submit(teamId, roundId, scores),
    (error) =>
      error instanceof ClientApiError &&
      error.code === "VERSION_CONFLICT" &&
      error.requestId === "fixture-id" &&
      error.fieldErrors?.version === "Stale",
  );
  await assert.rejects(api.admin.payments.evidence(paymentId).fetch(), invalid);
  await assert.rejects(
    api.admin.payments.evidence(paymentId).fetch(),
    (error) =>
      error instanceof ClientApiError &&
      error.status === 403 &&
      error.code === "FORBIDDEN",
  );
  await assert.rejects(
    api.admin.teams.list({ limit: 1, offset: 5 }).fetch(),
    invalid,
  );
});

// Keep the coverage inventory synchronized with actual exported route handlers.
// Auth provider operations use the existing typed Neon client and are exercised
// separately in the built-app browser flow.
test("the SDK inventory includes every implemented application route and method", () => {
  const routes: string[] = [];
  function walk(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "route.ts" && !path.includes("/auth/")) {
        const source = readFileSync(path, "utf8");
        const relative = path
          .replace(/^src\/app/, "")
          .replace(/\/route\.ts$/, "")
          .replace(/\[[^\]]+\]/g, "*");
        for (const match of source.matchAll(
          /export (?:const|async function) (GET|POST|PATCH|PUT|DELETE)\b/g,
        ))
          routes.push(`${match[1]} ${relative}`);
      }
    }
  }
  walk("src/app/api");
  const coverage = [
    ...jsonOperations.map(({ path, method }) => ({
      path,
      method: method ?? "GET",
    })),
    ...uploads.map(({ path }) => ({ path, method: "POST" })),
    ...downloads.map(({ url }) => ({ path: url, method: "GET" })),
  ].map(
    ({ path, method }) =>
      `${method} ${path.split("?")[0].replaceAll(teamId, "*").replaceAll(memberId, "*").replaceAll(roundId, "*").replaceAll(paymentId, "*").replaceAll(encodeURIComponent(judgeId), "*").replaceAll(delegatedStaff.id, "*")}`,
  );
  assert.deepEqual(coverage.sort(), routes.sort());
});

// Compile-time examples. The function is intentionally never executed.
function typeChecks() {
  const read: Promise<TeamDetail> = api.team.detail().get();
  const write: Promise<DayRoster> = api.team.roster.addVariable(add);
  const judgeRead: Promise<JudgeDashboard> = api.judge.dashboard().get();
  // @ts-expect-error team version is required
  void api.team.roster.addVariable({ day: 1, member: { name: "A" } });
  void api.admin.teams.reviewApproval(teamId, {
    // @ts-expect-error approval is enum constrained
    status: "PENDING",
    version: 1,
  });
  // @ts-expect-error judge assignment requires an ETag
  void api.admin.assignments.replace({ assignments });
  // @ts-expect-error payment evidence is a File, not an object key
  void api.team.uploadPayment("fake-key");
  // @ts-expect-error caller cannot select arbitrary response types
  const wrong: Promise<Payment> = api.team.detail().get();
  void [read, write, judgeRead, wrong];
}
void typeChecks;
