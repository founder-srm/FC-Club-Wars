import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import type {
  Approval,
  AttendanceTeam,
  DayRoster,
  Evaluation,
  LeaderboardEntry,
  Payment,
  Round,
  TeamDetail,
  TeamSummary,
} from "../src/contracts/models";

export async function exerciseEventRoutes(
  baseUrl: string,
  origin: string,
  objects: Map<string, Buffer>,
  pool: Pool,
) {
  const admin = "fixture-admin";
  const rep = "fixture-new-rep";
  const judge = "fixture-judge";
  const otherJudge = "fixture-other-judge";
  const call = (
    path: string,
    id?: string,
    method = "GET",
    body?: unknown,
    headers?: Record<string, string>,
  ) =>
    fetch(`${baseUrl}${path}`, {
      method,
      redirect: "manual",
      headers: {
        ...headers,
        ...(id ? { Cookie: `__Secure-neon-auth.session_token=${id}` } : {}),
        ...(!["GET", "HEAD"].includes(method) ? { Origin: origin } : {}),
        ...(body !== undefined && !(body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body:
        body instanceof FormData
          ? body
          : body === undefined
            ? undefined
            : JSON.stringify(body),
    });
  async function data<T>(response: Response, expected = 200): Promise<T> {
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return body.data;
  }
  async function denied(response: Response, status: number, code?: string) {
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    if (code) assert.equal(body.error.code, code);
  }

  const firstPage = await call("/api/admin/teams?limit=1", admin);
  assert.equal(firstPage.headers.get("x-next-offset"), "1");
  assert.equal(firstPage.headers.get("x-content-type-options"), "nosniff");
  assert.equal(firstPage.headers.get("x-powered-by"), null);
  const pageOne = await data<TeamSummary[]>(firstPage);
  const pageTwo = await data<TeamSummary[]>(
    await call("/api/admin/teams?limit=1&offset=1", admin),
  );
  assert.equal(pageOne.length, 1);
  assert.equal(pageTwo.length, 1);
  assert.notEqual(pageOne[0].id, pageTwo[0].id);
  await denied(await call("/api/admin/teams?limit=201", admin), 422);
  await denied(
    await call("/api/admin/teams?limit=1&limit=2", admin),
    422,
    "VALIDATION_ERROR",
  );
  await denied(
    await call("/api/admin/payments?unknown=x", admin),
    422,
    "VALIDATION_ERROR",
  );
  await denied(
    await call("/api/admin/attendance/export?day=1&day=2", admin),
    422,
    "VALIDATION_ERROR",
  );
  await denied(await call("/api/judge/dashboard", rep), 403);

  const adminCreatedName = `Admin-created Club ${randomUUID()}`;
  const adminCreated = await data<TeamSummary>(
    await call("/api/admin/teams", admin, "POST", {
      name: adminCreatedName,
      representativeId: "fixture-admin-created-rep",
    }),
    201,
  );
  const createdPath = `/api/admin/teams/${adminCreated.id}`;
  const renamed = await data<TeamSummary>(
    await call(createdPath, admin, "PATCH", {
      name: `${adminCreatedName} renamed`,
      version: adminCreated.version,
    }),
  );
  assert.equal(renamed.version, 2);
  await denied(
    await call(createdPath, admin, "PATCH", {
      name: "Stale rename",
      version: 1,
    }),
    409,
    "VERSION_CONFLICT",
  );
  assert.equal(
    (
      await data<TeamSummary[]>(
        await call("/api/admin/teams?approvalStatus=PENDING", admin),
      )
    ).some((team) => team.id === adminCreated.id),
    true,
  );
  await denied(
    await call(`${createdPath}?version=1`, admin, "DELETE"),
    409,
    "VERSION_CONFLICT",
  );
  assert.equal(
    (await call(`${createdPath}?version=${renamed.version}`, admin, "DELETE"))
      .status,
    204,
  );
  await denied(await call("/api/me", "fixture-admin-created-rep"), 403);
  const provisionedJudge = await data<{ id: string; isActive: boolean }>(
    await call("/api/admin/judges", admin, "POST", {
      userId: "fixture-admin-created-judge",
    }),
    201,
  );
  assert.equal(provisionedJudge.isActive, true);
  assert.equal(
    (await data<{ id: string }[]>(await call("/api/admin/judges", admin))).some(
      (judge) => judge.id === provisionedJudge.id,
    ),
    true,
  );
  assert.equal(
    (await call(`/api/admin/judges/${provisionedJudge.id}`, admin, "DELETE"))
      .status,
    204,
  );
  await denied(await call("/api/me", provisionedJudge.id), 403);

  const registration = {
    clubName: `Integration Club ${randomUUID()}`,
    repName: "Demo Representative",
    email: "demo@example.invalid",
  };
  await denied(
    await call("/api/registration", rep, "POST", {
      ...registration,
      role: "ADMIN",
    }),
    422,
  );
  const registered = await data<{ teamId: string; approvalStatus: Approval }>(
    await call("/api/registration", rep, "POST", registration),
    201,
  );
  assert.equal(registered.approvalStatus, "PENDING");
  assert.equal(
    (
      await data<typeof registered>(
        await call("/api/registration", rep, "POST", registration),
        201,
      )
    ).teamId,
    registered.teamId,
  );
  await denied(
    await call("/api/registration", "fixture-new-rep2", "POST", registration),
    409,
  );
  await denied(await call("/api/teams/me", rep), 403, "APPROVAL_REQUIRED");
  await denied(
    await call("/api/teams/me/roster", rep),
    403,
    "APPROVAL_REQUIRED",
  );
  await denied(
    await call("/api/teams/me/roster?day=1&day=2", "fixture-rep-rejected"),
    403,
    "APPROVAL_REQUIRED",
  );
  const teamId = registered.teamId;
  const adminTeamPath = `/api/admin/teams/${teamId}`;
  await denied(
    await call(`${adminTeamPath}/approval`, rep, "PATCH", {
      status: "APPROVED",
      version: 1,
    }),
    403,
  );
  await denied(
    await call(`${adminTeamPath}/approval`, judge, "PATCH", {
      status: "APPROVED",
      version: 1,
    }),
    403,
  );
  await data<TeamSummary>(
    await call(`${adminTeamPath}/approval`, admin, "PATCH", {
      status: "APPROVED",
      version: 1,
    }),
  );
  const readTeam = () =>
    call("/api/teams/me", rep).then((response) => data<TeamDetail>(response));
  let team = await readTeam();
  await denied(
    await call("/api/teams/me/roster?day=1&day=2", rep),
    422,
    "VALIDATION_ERROR",
  );
  await denied(
    await fetch(`${baseUrl}${adminTeamPath}`, {
      method: "PATCH",
      headers: {
        Origin: origin,
        Cookie: `__Secure-neon-auth.session_token=${admin}`,
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ name: "Invalid type", version: team.version }),
    }),
    415,
    "VALIDATION_ERROR",
  );
  await denied(
    await call("/api/teams/me", rep, "PATCH", {
      name: "Unreviewed rename",
      version: team.version,
    }),
    403,
  );
  assert.equal(
    (
      await data<TeamSummary>(
        await call("/api/teams/me", rep, "PATCH", {
          name: team.name,
          version: team.version,
        }),
      )
    ).version,
    team.version,
  );
  const constantInput = {
    members: Array.from({ length: 4 }, (_, index) => ({
      name: index === 0 ? "=2+2" : `Constant ${index + 1}`,
    })),
    version: team.version,
  };
  team = await data<TeamDetail>(
    await call("/api/teams/me/roster/constant", rep, "PUT", constantInput),
  );
  assert.equal(team.constantsLocked, true);
  assert.deepEqual(team.rosters[0].constant, team.rosters[1].constant);
  await denied(
    await call("/api/teams/me/roster/constant", rep, "PUT", {
      ...constantInput,
      version: team.version,
    }),
    409,
    "CONSTANT_LOCKED",
  );

  const variablePath = "/api/teams/me/roster/variable";
  const add = (
    day: number,
    member: { name: string } | { existingMemberId: string },
    version: number,
  ) => call(variablePath, rep, "POST", { day, member, version });
  let day1 = await data<DayRoster>(
    await add(1, { name: "Shared variable" }, team.version),
    201,
  );
  const shared = day1.variable[0];
  const day2 = await data<DayRoster>(
    await add(2, { existingMemberId: shared.id }, day1.version),
    201,
  );
  assert.equal(day2.variable[0].id, shared.id);
  day1 = await data<DayRoster>(
    await call(`${variablePath}/${shared.id}?day=1`, rep, "PATCH", {
      replacement: { name: "Day one replacement" },
      version: day2.version,
    }),
  );
  assert.equal((await readTeam()).rosters[1].variable[0].id, shared.id);
  const removed = await data<DayRoster>(
    await call(
      `${variablePath}/${shared.id}?day=2&version=${day1.version}`,
      rep,
      "DELETE",
    ),
  );
  assert.equal(removed.variable.length, 0);
  const restored = await data<DayRoster>(
    await add(2, { existingMemberId: shared.id }, removed.version),
    201,
  );
  day1 = await data<DayRoster>(await call("/api/teams/me/roster?day=1", rep));
  assert.equal(day1.version, restored.version);
  for (const name of ["Variable 2", "Variable 3"])
    day1 = await data<DayRoster>(await add(1, { name }, day1.version), 201);
  const race = await Promise.all([
    add(1, { name: "Variable 4A" }, day1.version),
    add(1, { name: "Variable 4B" }, day1.version),
  ]);
  assert.deepEqual(race.map((response) => response.status).sort(), [201, 409]);
  await denied(
    race.find((response) => response.status === 409)!,
    409,
    "VERSION_CONFLICT",
  );
  team = await readTeam();
  assert.equal(team.rosters[0].count, 8);
  assert.equal(team.rosters[1].count, 5);
  // A full day one must leave all four independent day-two slots available.
  let second = team.rosters[1];
  for (const name of ["Day 2 B", "Day 2 C", "Day 2 D"])
    second = await data<DayRoster>(await add(2, { name }, second.version), 201);
  team = await readTeam();
  assert.deepEqual(
    team.rosters.map((row) => row.count),
    [8, 8],
  );
  assert.deepEqual(team.rosters[0].constant, team.rosters[1].constant);
  const people = team.rosters.flatMap((row) => [
    ...row.constant,
    ...row.variable,
  ]);
  assert.equal(new Set(people.map((member) => member.id)).size, 12);
  await denied(
    await add(2, { name: "Day 2 fifth variable" }, team.version),
    409,
    "ROSTER_LIMIT",
  );
  // Direct SQL must reject a fifth variable on either day, even if the
  // member already has a valid membership on the other day.
  for (const [target, other] of [
    [0, 1],
    [1, 0],
  ]) {
    await assert.rejects(
      pool.query(
        "insert into roster (team_id,member_id,day) values ($1,$2,$3)",
        [teamId, team.rosters[other].variable[0].id, team.rosters[target].day],
      ),
      { code: "23514", constraint: "team_roster_limits" },
    );
  }
  // Leave room for the later dashboard edit and test overlap below capacity.
  for (const member of second.variable.filter((m) => m.id !== shared.id)) {
    second = await data<DayRoster>(
      await call(
        `${variablePath}/${member.id}?day=2&version=${second.version}`,
        rep,
        "DELETE",
      ),
    );
  }
  team = await readTeam();
  assert.equal(team.rosters[1].count, 5);
  await assert.rejects(
    pool.query("insert into roster (team_id,member_id,day) values ($1,$2,2)", [
      teamId,
      team.rosters[0].constant[0].id,
    ]),
    { code: "23514", constraint: "team_roster_limits" },
  );
  await assert.rejects(
    pool.query(
      "delete from roster where team_id=$1 and member_id=$2 and day=0",
      [teamId, team.rosters[0].constant[0].id],
    ),
    { code: "23514" },
  );
  await denied(
    await add(1, { name: "Variable 5" }, team.version),
    409,
    "ROSTER_LIMIT",
  );
  await denied(
    await add(
      2,
      { existingMemberId: team.rosters[0].constant[0].id },
      team.version,
    ),
    409,
    "ROSTER_LIMIT",
  );
  const unrelatedTeam = await data<TeamDetail>(
    await call("/api/teams/me", "fixture-rep-approved"),
  );
  const unrelatedRoster = await data<TeamDetail>(
    await call(
      `/api/admin/teams/${unrelatedTeam.id}/roster/constant`,
      admin,
      "PUT",
      {
        members: [1, 2, 3, 4].map((index) => ({ name: `Unrelated ${index}` })),
        version: unrelatedTeam.version,
      },
    ),
  );
  const corrected = await data<TeamDetail>(
    await call(
      `/api/admin/teams/${unrelatedTeam.id}/roster/constant`,
      admin,
      "PUT",
      {
        members: [
          ...unrelatedRoster.rosters[0].constant.slice(0, 3).map(({ id }) => ({
            existingMemberId: id,
          })),
          { name: "Admin correction" },
        ],
        version: unrelatedRoster.version,
      },
    ),
  );
  assert.equal(corrected.constantsLocked, true);
  assert.deepEqual(
    corrected.rosters[0].constant,
    corrected.rosters[1].constant,
  );
  assert.ok(
    corrected.rosters[0].constant.some((m) => m.name === "Admin correction"),
  );
  await assert.rejects(
    pool.query("update teams set constants_locked=false where id=$1", [
      unrelatedTeam.id,
    ]),
    { code: "23514" },
  );
  await denied(
    await add(
      2,
      { existingMemberId: unrelatedRoster.rosters[0].constant[0].id },
      team.version,
    ),
    404,
    "NOT_FOUND",
  );
  await denied(
    await call(
      `${variablePath}/${randomUUID()}?day=2&version=${team.version}`,
      rep,
      "DELETE",
    ),
    404,
  );
  await denied(await call(adminTeamPath, "fixture-rep-approved"), 403);

  const upload = (bytes: Uint8Array, type: string) => {
    const form = new FormData();
    form.set("file", new Blob([Buffer.from(bytes)], { type }), "demo.png");
    return form;
  };
  const image = await sharp({
    create: { width: 4, height: 4, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  await denied(
    await call("/api/teams/me/logo", rep, "POST", upload(image, "image/jpeg")),
    415,
    "UPLOAD_INVALID",
  );
  const escalatedPath = upload(image, "image/png");
  escalatedPath.set("key", "payment/other-team/evil.webp");
  await denied(
    await call("/api/teams/me/logo", rep, "POST", escalatedPath),
    422,
    "UPLOAD_INVALID",
  );
  const initialLogo = await data<{ logoUrl: string }>(
    await call("/api/teams/me/logo", rep, "POST", upload(image, "image/png")),
  );
  const logo = await data<{ logoUrl: string }>(
    await call("/api/teams/me/logo", rep, "POST", upload(image, "image/png")),
  );
  assert.notEqual(logo.logoUrl, initialLogo.logoUrl);
  const refreshedTeam = await data<TeamDetail>(
    await call("/api/teams/me", rep),
  );
  assert.equal(refreshedTeam.logoUrl, logo.logoUrl);
  assert.equal((await call(logo.logoUrl, rep)).status, 200);
  await denied(await call(logo.logoUrl), 404);
  const firstPayment = await data<{ paymentId: string }>(
    await call(
      "/api/teams/me/payment",
      rep,
      "POST",
      upload(image, "image/png"),
    ),
    201,
  );
  const pendingPayments = await data<Payment[]>(
    await call("/api/admin/payments?status=PENDING", admin),
  );
  assert.ok(
    pendingPayments.some((payment) => payment.id === firstPayment.paymentId),
  );
  assert.ok(pendingPayments.every((payment) => !("evidenceKey" in payment)));
  const evidencePath = `/api/admin/payments/${firstPayment.paymentId}/evidence`;
  await denied(await call(evidencePath, rep), 403);
  await denied(await call(evidencePath), 401);
  assert.equal(
    (await call(evidencePath, admin)).headers.get("content-type"),
    "image/webp",
  );
  const before = objects.size;
  await denied(
    await call(
      "/api/teams/me/payment",
      rep,
      "POST",
      upload(image, "image/png"),
    ),
    409,
  );
  assert.equal(objects.size, before);
  // Precondition must reject an unavailable payment before parsing/decoding.
  await denied(
    await call(
      "/api/teams/me/payment",
      rep,
      "POST",
      upload(image, "image/jpeg"),
    ),
    409,
    "HISTORY_CONFLICT",
  );

  await data<Payment>(
    await call(
      `/api/admin/payments/${firstPayment.paymentId}`,
      admin,
      "PATCH",
      { status: "REJECTED", reason: "Demo review", version: 1 },
    ),
  );
  await denied(
    await call(
      `/api/admin/payments/${firstPayment.paymentId}`,
      admin,
      "PATCH",
      { status: "VERIFIED", version: 1 },
    ),
    409,
    "VERSION_CONFLICT",
  );
  const replacement = await data<{ paymentId: string }>(
    await call(
      "/api/teams/me/payment",
      rep,
      "POST",
      upload(image, "image/png"),
    ),
    201,
  );
  await data<Payment>(
    await call(`/api/admin/payments/${replacement.paymentId}`, admin, "PATCH", {
      status: "VERIFIED",
      version: 1,
    }),
  );
  assert.equal((await readTeam()).paymentStatus, "VERIFIED");

  const attendancePath = `/api/admin/attendance?day=1&teamId=${teamId}`;
  const [attendance] = await data<AttendanceTeam[]>(
    await call(attendancePath, admin),
  );
  assert.equal(attendance.members.length, 8);
  const marks = [
    { memberId: attendance.members[0].id, status: "PRESENT" },
    { memberId: attendance.members[1].id, status: "ABSENT" },
  ];
  const attendanceInput = {
    day: 1,
    teamId,
    version: attendance.version,
    marks,
  };
  await denied(
    await call("/api/admin/attendance", admin, "PUT", {
      ...attendanceInput,
      marks: [{ memberId: randomUUID(), status: "ABSENT" }],
    }),
    422,
  );
  const saved = await data<AttendanceTeam>(
    await call("/api/admin/attendance", admin, "PUT", attendanceInput),
  );
  assert.equal(
    saved.members.filter((member) => member.status === "UNMARKED").length,
    6,
  );
  await denied(
    await call("/api/admin/attendance", admin, "PUT", attendanceInput),
    409,
    "VERSION_CONFLICT",
  );
  const attendanceRace = await Promise.all(
    ["PRESENT", "ABSENT"].map((status) =>
      call("/api/admin/attendance", admin, "PUT", {
        ...attendanceInput,
        version: saved.version,
        marks: [{ memberId: attendance.members[2].id, status }],
      }),
    ),
  );
  assert.deepEqual(
    attendanceRace.map((response) => response.status).sort(),
    [200, 409],
  );
  await denied(
    attendanceRace.find((response) => response.status === 409)!,
    409,
    "VERSION_CONFLICT",
  );
  const currentTeam = await readTeam();
  await denied(
    await call(
      `${variablePath}/${team.rosters[0].variable[0].id}?day=1&version=${currentTeam.version}`,
      rep,
      "DELETE",
    ),
    409,
    "HISTORY_CONFLICT",
  );
  const editedMember = currentTeam.rosters[0].constant[0];
  await data(
    await call(`${adminTeamPath}/members/${editedMember.id}`, admin, "PATCH", {
      name: "Renamed constant",
      version: editedMember.version,
    }),
  );
  await denied(
    await call(`${adminTeamPath}/members/${editedMember.id}`, admin, "PATCH", {
      name: "Stale member rename",
      version: editedMember.version,
    }),
    409,
    "VERSION_CONFLICT",
  );
  assert.equal(
    (await readTeam()).rosters[0].constant.find(
      (member) => member.id === editedMember.id,
    )?.name,
    "Renamed constant",
  );
  assert.equal(
    (
      await data<AttendanceTeam[]>(await call(attendancePath, admin))
    )[0].members.find((member) => member.id === editedMember.id)?.name,
    editedMember.name,
  );
  const exported = await call(
    `/api/admin/attendance/export?day=1&teamId=${teamId}`,
    admin,
  );
  assert.equal(exported.status, 200);
  const csv = await exported.text();
  assert.match(csv, /UNMARKED/);
  assert.match(csv, /"'=2\+2"/);
  await denied(
    await call(`/api/admin/attendance/export?day=1&teamId=${teamId}`, rep),
    403,
  );
  const [dayTwoAttendance] = await data<AttendanceTeam[]>(
    await call(`/api/admin/attendance?day=2&teamId=${teamId}`, admin),
  );
  assert.equal(
    dayTwoAttendance.members.filter((member) => member.status !== "UNMARKED")
      .length,
    0,
  );
  const dayTwoTeam = await readTeam();
  await data(
    await call("/api/admin/attendance", admin, "PUT", {
      day: 2,
      teamId,
      version: dayTwoTeam.version,
      marks: [{ memberId: dayTwoAttendance.members[0].id, status: "PRESENT" }],
    }),
  );
  await denied(
    await add(2, { name: "Locked day two" }, (await readTeam()).version),
    409,
    "HISTORY_CONFLICT",
  );

  const round1 = await data<Round>(
    await call("/api/admin/rounds", admin, "POST", {
      name: "Test Round 1",
      order: 1,
      criteria: [
        { name: "A", maxScore: 10 },
        { name: "B", maxScore: 20 },
      ],
    }),
    201,
  );
  const round2 = await data<Round>(
    await call("/api/admin/rounds", admin, "POST", {
      name: "Test Round 2",
      order: 2,
      criteria: [{ name: "C", maxScore: 20 }],
    }),
    201,
  );
  const disposable = await data<Round>(
    await call("/api/admin/rounds", admin, "POST", {
      name: "Unscored Round",
      order: 3,
      criteria: [{ name: "Original", maxScore: 10 }],
    }),
    201,
  );
  const editedRound = await data<Round>(
    await call(`/api/admin/rounds/${disposable.id}`, admin, "PATCH", {
      criteria: [{ name: "Updated", maxScore: 15 }],
      version: disposable.version,
    }),
  );
  assert.equal(editedRound.criteria[0].name, "Updated");
  await denied(
    await call(`/api/admin/rounds/${disposable.id}`, admin, "PATCH", {
      name: "Stale round",
      version: disposable.version,
    }),
    409,
    "VERSION_CONFLICT",
  );
  assert.equal(
    (await call(`/api/admin/rounds/${disposable.id}`, admin, "DELETE")).status,
    204,
  );
  assert.equal(await data(await call("/api/rounds/active", judge)), null);
  const readRounds = async () =>
    data<Round[]>(await call("/api/admin/rounds", admin));
  const activate = async (roundId: string, snapshot?: Round[]) => {
    const rows = snapshot ?? (await readRounds());
    const active = rows.find((round) => round.isActive);
    const target = rows.find((round) => round.id === roundId)!;
    return call(`/api/admin/rounds/${roundId}/activate`, admin, "POST", {
      version: target.version,
      incompleteReason:
        "Synthetic scenario intentionally leaves other evaluations missing",
      expectedActive: active
        ? { id: active.id, version: active.version }
        : null,
    });
  };
  const snapshot = await readRounds();
  const roundRace = await Promise.all([
    activate(round1.id, snapshot),
    activate(round2.id, snapshot),
  ]);
  assert.deepEqual(
    roundRace.map((response) => response.status).sort(),
    [200, 409],
  );
  await denied(
    roundRace.find((response) => response.status === 409)!,
    409,
    "VERSION_CONFLICT",
  );
  const assign = async (
    assignments: { judgeId: string; teamId: string }[],
    etag?: string,
  ) => {
    const tag =
      etag ??
      (await call("/api/admin/judge-assignments", admin)).headers.get("etag");
    assert.ok(tag);
    return call(
      "/api/admin/judge-assignments",
      admin,
      "PUT",
      { assignments },
      { "If-Match": tag },
    );
  };
  assert.equal(
    (await data<Round[]>(await call("/api/admin/rounds", admin))).filter(
      (round) => round.isActive,
    ).length,
    1,
  );
  await data<Round>(await activate(round1.id));
  await denied(
    await call(`/api/admin/rounds/${round2.id}/activate`, judge, "POST"),
    403,
  );
  const oldTag = (
    await call("/api/admin/judge-assignments", admin)
  ).headers.get("etag");
  assert.ok(oldTag);
  await data(await assign([{ judgeId: judge, teamId }], oldTag));
  await denied(await assign([], oldTag), 409, "VERSION_CONFLICT");
  assert.deepEqual(
    await data(await call("/api/admin/judge-assignments", admin)),
    [{ judgeId: judge, teamId }],
  );
  assert.equal(
    (await data<{ id: string }[]>(await call("/api/judge/teams", judge)))[0].id,
    teamId,
  );
  assert.deepEqual(await data(await call("/api/judge/teams", otherJudge)), []);
  const evalPath = `/api/judge/evaluations/${teamId}/${round1.id}`;
  const scores = [
    { criterionId: round1.criteria[0].id, score: 8 },
    { criterionId: round1.criteria[1].id, score: 17 },
  ];
  await denied(
    await call(evalPath, otherJudge, "PUT", { scores }),
    403,
    "ASSIGNMENT_REQUIRED",
  );
  await denied(
    await call(evalPath, judge, "PUT", { scores: [scores[0], scores[0]] }),
    422,
  );
  await denied(
    await call(evalPath, judge, "PUT", {
      scores: [{ ...scores[0], score: 11 }, scores[1]],
    }),
    422,
  );
  // Two first-time writes for the same evaluation serialize on that team's row.
  // While those writes are blocked, an independent team's score must finish.
  const {
    rows: [secondTeam],
  } = await pool.query<{ id: string }>(
    "select id from teams where representative_id = 'fixture-rep-approved'",
  );
  await data(
    await assign([
      { judgeId: judge, teamId },
      { judgeId: otherJudge, teamId: secondTeam.id },
    ]),
  );
  const blocker = await pool.connect();
  let sameTeamWrites: Promise<Response>[] = [];
  try {
    await blocker.query("begin");
    await blocker.query("select id from teams where id = $1 for update", [
      teamId,
    ]);
    const {
      rows: [pid],
    } = await blocker.query<{ pid: number }>("select pg_backend_pid() as pid");
    sameTeamWrites = [
      call(evalPath, judge, "PUT", { scores }),
      call(evalPath, judge, "PUT", { scores }),
    ];
    let blocked = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const {
        rows: [state],
      } = await pool.query<{ blocked: boolean }>(
        "select exists(select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))) as blocked",
        [pid.pid],
      );
      if (state.blocked) {
        blocked = true;
        break;
      }
      await delay(50);
    }
    assert.ok(blocked, "Expected scoring to wait for the locked team.");
    const independent = await fetch(
      `${baseUrl}/api/judge/evaluations/${secondTeam.id}/${round1.id}`,
      {
        method: "PUT",
        signal: AbortSignal.timeout(5000),
        headers: {
          Origin: origin,
          Cookie: `__Secure-neon-auth.session_token=${otherJudge}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          scores: scores.map((item) => ({ ...item, score: 0 })),
        }),
      },
    );
    assert.equal(independent.status, 200);
  } finally {
    await blocker.query("rollback");
    blocker.release();
  }
  const concurrentWrites = await Promise.all(sameTeamWrites);
  assert.deepEqual(
    concurrentWrites.map((response) => response.status).sort(),
    [200, 409],
  );
  let evaluation = await data<Evaluation>(
    concurrentWrites.find((response) => response.status === 200)!,
  );
  const initialId = evaluation.id;
  await denied(
    concurrentWrites.find((response) => response.status === 409)!,
    409,
    "VERSION_CONFLICT",
  );
  // Direct SQL cannot bypass service-level score, version or payment invariants.
  await assert.rejects(
    pool.query(
      "update criterion_scores set score_hundredths=max_score_hundredths+1 where evaluation_id=$1",
      [initialId],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    pool.query(
      "update criteria set max_score_hundredths=max_score_hundredths+1 where id=$1",
      [round1.criteria[0].id],
    ),
    { code: "23503" },
  );
  await assert.rejects(
    pool.query(
      "insert into criteria (round_id,name,\"order\",max_score_hundredths) values ($1,'a',99,100)",
      [round1.id],
    ),
    { code: "23505" },
  );
  await assert.rejects(
    pool.query("update teams set version=0 where id=$1", [teamId]),
    { code: "23514" },
  );
  await assert.rejects(
    pool.query(
      "insert into payments (team_id,evidence_key) values ($1,'synthetic-duplicate')",
      [teamId],
    ),
    { code: "23505" },
  );
  assert.equal(
    (
      await data<Evaluation[]>(
        await call(`/api/judge/evaluations?roundId=${round1.id}`, judge),
      )
    )[0].id,
    initialId,
  );
  const otherEvaluations = await data<Evaluation[]>(
    await call(`/api/judge/evaluations?roundId=${round1.id}`, otherJudge),
  );
  assert.equal(otherEvaluations.length, 1);
  assert.equal(otherEvaluations[0].teamId, secondTeam.id);
  const rounded = await data<{ entries: LeaderboardEntry[] }>(
    await call("/api/leaderboard", admin),
  );
  assert.equal(
    rounded.entries.find((entry) => entry.name === registration.clubName)
      ?.score,
    416.67,
  );
  await denied(
    await call(evalPath, judge, "PUT", { scores }),
    409,
    "VERSION_CONFLICT",
  );
  evaluation = await data<Evaluation>(
    await call(evalPath, judge, "PUT", {
      scores: [
        { ...scores[0], score: 10 },
        { ...scores[1], score: 20 },
      ],
      version: evaluation.version,
    }),
  );
  assert.equal(evaluation.id, initialId);
  assert.equal(evaluation.version, 2);
  await data(
    await call(
      `/api/judge/evaluations/${secondTeam.id}/${round1.id}`,
      otherJudge,
      "PUT",
      {
        scores: [
          { ...scores[0], score: 10 },
          { ...scores[1], score: 20 },
        ],
        version: otherEvaluations[0].version,
      },
    ),
  );
  await denied(
    await call(evalPath, judge, "PUT", { scores, version: 1 }),
    409,
    "VERSION_CONFLICT",
  );
  await denied(
    await assign([{ judgeId: otherJudge, teamId }]),
    409,
    "HISTORY_CONFLICT",
  );
  await denied(await call("/api/leaderboard"), 403, "LEADERBOARD_PRIVATE");
  for (const id of [rep, judge])
    await denied(
      await call("/api/leaderboard", id),
      403,
      "LEADERBOARD_PRIVATE",
    );
  assert.deepEqual(
    await data(await call("/api/admin/settings/leaderboard", admin)),
    { public: false },
  );
  const preview = await data<{ public: boolean; entries: LeaderboardEntry[] }>(
    await call("/api/leaderboard", admin),
  );
  assert.equal(preview.public, false);
  assert.equal(
    preview.entries.find((entry) => entry.name === registration.clubName)
      ?.score,
    500,
  );
  assert.equal(
    preview.entries.filter((entry) => entry.rank === 1 && entry.score === 500)
      .length,
    2,
  );
  const switchRace = await Promise.all([
    activate(round2.id),
    call(evalPath, judge, "PUT", {
      scores: [
        { ...scores[0], score: 10 },
        { ...scores[1], score: 19 },
      ],
      version: evaluation.version,
    }),
  ]);
  assert.equal(switchRace[0].status, 200);
  assert.ok([200, 409].includes(switchRace[1].status));
  const expectedVersion =
    evaluation.version + Number(switchRace[1].status === 200);
  if (switchRace[1].status === 200)
    assert.equal(
      (await data<Evaluation>(switchRace[1])).version,
      expectedVersion,
    );
  else await denied(switchRace[1], 409, "ROUND_INACTIVE");
  const afterSwitch = (
    await data<Evaluation[]>(
      await call(`/api/judge/evaluations?roundId=${round1.id}`, judge),
    )
  )[0];
  assert.equal(afterSwitch.version, expectedVersion);
  assert.equal(
    afterSwitch.scores.find(
      (score) => score.criterionId === scores[1].criterionId,
    )?.score,
    switchRace[1].status === 200 ? 19 : 20,
  );
  await denied(
    await call(evalPath, judge, "PUT", { scores, version: evaluation.version }),
    409,
    "ROUND_INACTIVE",
  );
  await denied(
    await call(`/api/admin/rounds/${round1.id}`, admin, "DELETE"),
    409,
    "HISTORY_CONFLICT",
  );
  if (switchRace[1].status === 200) {
    await data(await activate(round1.id));
    await data(
      await call(evalPath, judge, "PUT", {
        scores: [
          { ...scores[0], score: 10 },
          { ...scores[1], score: 20 },
        ],
        version: afterSwitch.version,
      }),
    );
    await data(await activate(round2.id));
  }
  await data<Evaluation>(
    await call(`/api/judge/evaluations/${teamId}/${round2.id}`, judge, "PUT", {
      scores: [{ criterionId: round2.criteria[0].id, score: 20 }],
    }),
  );
  await data(
    await call("/api/admin/settings/leaderboard", admin, "PATCH", {
      public: true,
    }),
  );
  const publishedResponse = await call("/api/leaderboard");
  const etag = publishedResponse.headers.get("etag");
  assert.ok(etag);
  const published = await data<{
    public: boolean;
    entries: LeaderboardEntry[];
  }>(publishedResponse);
  const conditional = () =>
    fetch(`${baseUrl}/api/leaderboard`, { headers: { "If-None-Match": etag } });
  assert.equal((await conditional()).status, 304);
  await pool.query("update teams set updated_at=now()+interval '1 hour'");
  assert.equal(
    (await conditional()).status,
    304,
    "Private team changes must not change the public representation.",
  );
  // Score changes immediately invalidate the cached representation.
  const round2Evaluation = (
    await data<Evaluation[]>(
      await call(`/api/judge/evaluations?roundId=${round2.id}`, judge),
    )
  )[0];
  await data(
    await call(`/api/judge/evaluations/${teamId}/${round2.id}`, judge, "PUT", {
      scores: [{ criterionId: round2.criteria[0].id, score: 18 }],
      version: round2Evaluation.version,
    }),
  );
  const changed = await conditional();
  assert.notEqual(changed.headers.get("etag"), etag);
  const changedBoard = await data<{ entries: LeaderboardEntry[] }>(changed);
  assert.equal(
    changedBoard.entries.find((entry) => entry.name === registration.clubName)
      ?.score,
    950,
  );
  assert.equal(published.entries[0].score, 1000);
  assert.equal(published.entries[0].rank, 1);
  assert.deepEqual(Object.keys(published.entries[0]).sort(), [
    "logoUrl",
    "name",
    "rank",
    "score",
  ]);
  assert.equal((await call(logo.logoUrl)).status, 200);
  if (process.env.TEST_BROWSER === "1") {
    const { exerciseReviewUi } = await import("./ui.integration-cases");
    await exerciseReviewUi(origin, teamId, registration.clubName);
  }
  await data(
    await call("/api/admin/settings/leaderboard", admin, "PATCH", {
      public: false,
    }),
  );
  await denied(await call("/api/leaderboard"), 403, "LEADERBOARD_PRIVATE");
  await denied(await conditional(), 403, "LEADERBOARD_PRIVATE");
  await denied(await call(logo.logoUrl), 404);
  const finalTeam = await data<TeamDetail>(await call(adminTeamPath, admin));
  assert.equal(
    (
      await call(
        `${adminTeamPath}?version=${finalTeam.version}`,
        admin,
        "DELETE",
      )
    ).status,
    204,
  );
  await denied(await call("/api/me", rep), 403);
  assert.equal(
    (await call(`/api/admin/payments/${replacement.paymentId}/evidence`, admin))
      .status,
    200,
  );
  assert.equal(
    (await data<AttendanceTeam[]>(await call(attendancePath, admin)))[0].members
      .length,
    8,
  );
}
