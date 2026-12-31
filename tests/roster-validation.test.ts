import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { apiResponses } from "../src/contracts/read-contracts";
import {
  assignmentsSchema,
  attendanceInputSchema,
  constantSchema,
  evaluationSchema,
  roundCreateSchema,
  scoreSchema,
  visibilitySchema,
} from "../src/contracts/validation";

const member = (name: string) => ({ id: randomUUID(), name, version: 1 });
const fixed = ["A", "B", "C", "D"].map(member);
const variables = ["E", "F", "G", "H"].map(member);
const team = {
  id: randomUUID(),
  name: "Example club",
  approvalStatus: "APPROVED",
  paymentStatus: "NOT_SUBMITTED",
  logoUrl: null,
  paymentReason: null,
  constantsLocked: true,
  version: 2,
};

function day(day: number, variable = variables, constant = fixed) {
  return {
    day,
    constant,
    variable,
    count: constant.length + variable.length,
    version: team.version,
    attendanceLocked: false,
  };
}

test("the fixed roster accepts four distinct people and rejects repeated names or IDs", () => {
  const valid = (members: unknown[]) =>
    constantSchema.safeParse({ members, version: 1 }).success;
  const names = fixed.map(({ name }) => ({ name }));
  assert.ok(valid(names));
  assert.ok(!valid(names.slice(1)));
  assert.ok(!valid([...names, { name: "E" }]));
  assert.ok(!valid([...names.slice(1), { name: " d " }]));
  assert.ok(
    !valid([
      ...names.slice(2),
      { existingMemberId: fixed[0].id },
      { existingMemberId: fixed[0].id.toUpperCase() },
    ]),
  );
});

test("team responses allow four different variables per day and share the fixed four", () => {
  const valid = (...rosters: ReturnType<typeof day>[]) =>
    apiResponses.teamDetail.safeParse({ ...team, rosters }).success;
  assert.ok(valid(day(1), day(2)));
  assert.ok(valid(day(2, variables.slice(2)), day(1, variables.slice(0, 2))));
  const otherVariables = ["I", "J", "K", "L"].map(member);
  assert.ok(valid(day(1), day(2, otherVariables)));
  const tooMany = [...variables, member("Extra")];
  assert.ok(!valid(day(1, tooMany), day(2, [])));
  assert.ok(!valid(day(1, []), day(2, tooMany)));
  assert.ok(!valid(day(1), day(2, [], [...fixed.slice(1), member("Other")])));
  assert.ok(!valid(day(1), day(2, [fixed[0]])));
  assert.ok(!valid(day(1), day(2, [variables[0], variables[0]])));
  assert.ok(!valid(day(1), day(1)));
  assert.ok(!valid(day(1)));
  assert.ok(!valid(day(1), { ...day(2), count: 7 }));
  assert.ok(!valid(day(1), { ...day(2), version: 1 }));
  assert.ok(
    apiResponses.teamDetail.safeParse({
      ...team,
      constantsLocked: false,
      rosters: [day(1, [], []), day(2, [], [])],
    }).success,
  );
});

test("attendance, judging and scoring reject repeated identities in a single request", () => {
  const marks = [...fixed, ...variables].map(({ id }) => ({
    memberId: id,
    status: "PRESENT",
  }));
  const attendance = { day: 1, teamId: team.id, version: 2, marks };
  assert.ok(attendanceInputSchema.safeParse(attendance).success);
  assert.ok(
    !attendanceInputSchema.safeParse({
      ...attendance,
      marks: [...marks, { memberId: randomUUID(), status: "ABSENT" }],
    }).success,
  );
  assert.ok(
    !attendanceInputSchema.safeParse({
      ...attendance,
      marks: [marks[0], { ...marks[0], status: "ABSENT" }],
    }).success,
  );
  assert.ok(
    !assignmentsSchema.safeParse({
      assignments: ["judge-a", "judge-b"].map((judgeId) => ({
        judgeId,
        teamId: team.id,
      })),
    }).success,
  );
  assert.ok(
    !evaluationSchema.safeParse({
      scores: [1, 2].map((score) => ({ score, criterionId: fixed[0].id })),
    }).success,
  );
});

test("scores round-trip through integer hundredths and a positive maximum cannot round to zero", () => {
  for (const value of [0, 0.01, 0.29, 1.15, 999999.99, 1000000])
    assert.ok(scoreSchema.safeParse(value).success);
  for (const value of [-1, 1e-9, 2.001, 1000000.01])
    assert.ok(!scoreSchema.safeParse(value).success);
  assert.ok(
    !roundCreateSchema.safeParse({
      name: "Opening round",
      order: 1,
      criteria: [{ name: "Accuracy", maxScore: 1e-9 }],
    }).success,
  );
});

test("leaderboard visibility is boolean and normalized scores stay within 0–1000", () => {
  const valid = (score: number, rank = 1) =>
    apiResponses.board.safeParse({
      public: true,
      updatedAt: null,
      entries: [{ name: team.name, logoUrl: null, score, rank }],
    }).success;
  assert.ok(visibilitySchema.safeParse({ public: false }).success);
  assert.ok(!visibilitySchema.safeParse({ public: "false" }).success);
  assert.ok(valid(0) && valid(1000));
  assert.ok(!valid(1000.01) && !valid(-0.01) && !valid(1, 0));
});
