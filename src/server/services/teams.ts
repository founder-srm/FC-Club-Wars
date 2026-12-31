import "server-only";
import type { ListPage } from "@/server/http/pagination";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type {
  Approval,
  Day,
  DayRoster,
  Me,
  Member,
  TeamDetail,
  TeamSummary,
} from "@/contracts/models";
import type { memberInputSchema } from "@/contracts/validation";
import { FIXED_MEMBERS, VARIABLE_LIMIT } from "@/contracts/roster";
import type { z } from "zod";
import { getDb } from "@/db";
import { appUsers, members, payments, roster, teams } from "@/db/schema";
import { ApiError } from "@/server/http/errors";
import { providerIdentity } from "@/server/auth/provider-identity";
import { requireRole } from "@/server/auth/policy";
import {
  bumpTeam,
  checkVersion,
  isUniqueViolation,
  lockActor,
  lockTeam,
  lockEvent,
  type Reader,
  type Transaction,
} from "./access";

type TeamRow = typeof teams.$inferSelect;
type MemberInput = z.infer<typeof memberInputSchema>;
type RosterRow = Member & { day: number };

export function logoUrl(team: Pick<TeamRow, "id" | "logoKey">) {
  if (!team.logoKey) return null;
  const revision = createHash("sha256")
    .update(team.logoKey)
    .digest("hex")
    .slice(0, 24);
  return `/api/teams/${team.id}/logo?v=${revision}`;
}

async function summaries(db: Reader, rows: TeamRow[]) {
  if (!rows.length) return [];
  const latest = await db
    .selectDistinctOn([payments.teamId], {
      teamId: payments.teamId,
      status: payments.status,
      reason: payments.reason,
    })
    .from(payments)
    .where(
      inArray(
        payments.teamId,
        rows.map((team) => team.id),
      ),
    )
    .orderBy(payments.teamId, desc(payments.createdAt), desc(payments.id));
  const statuses = new Map(latest.map((payment) => [payment.teamId, payment]));
  return rows.map((team) => ({
    summary: {
      id: team.id,
      name: team.name,
      logoUrl: logoUrl(team),
      approvalStatus: team.approvalStatus,
      paymentStatus: statuses.get(team.id)?.status ?? "NOT_SUBMITTED",
      version: team.version,
    } satisfies TeamSummary,
    paymentReason:
      statuses.get(team.id)?.status === "REJECTED"
        ? statuses.get(team.id)!.reason
        : null,
  }));
}
async function teamSummaries(
  db: Reader,
  rows: TeamRow[],
): Promise<TeamSummary[]> {
  return (await summaries(db, rows)).map((entry) => entry.summary);
}

async function findTeam(db: Reader, id: string): Promise<TeamRow> {
  const [team] = await db
    .select()
    .from(teams)
    .where(and(eq(teams.id, id), isNull(teams.archivedAt)));
  if (!team) throw new ApiError(404, "NOT_FOUND", "Team not found.");
  return team;
}

function assertReadable(team: TeamRow, actor: Me) {
  if (actor.role === "ADMIN") return;
  if (actor.role !== "REP" || team.representativeId !== actor.id)
    throw new ApiError(404, "NOT_FOUND", "Team not found.");
  if (team.approvalStatus !== "APPROVED")
    throw new ApiError(
      403,
      "APPROVAL_REQUIRED",
      "Your registration must be approved.",
    );
}

async function rosterRows(db: Reader, teamId: string): Promise<RosterRow[]> {
  return db
    .select({
      id: members.id,
      name: members.name,
      version: members.version,
      day: roster.day,
    })
    .from(roster)
    .innerJoin(members, eq(members.id, roster.memberId))
    .where(eq(roster.teamId, teamId))
    .orderBy(asc(members.createdAt), asc(members.id));
}

function dayRoster(team: TeamRow, rows: RosterRow[], day: Day): DayRoster {
  const project = ({ id, name, version }: RosterRow): Member => ({
    id,
    name,
    version,
  });
  const constant = rows.filter((row) => row.day === 0).map(project);
  const variable = rows.filter((row) => row.day === day).map(project);
  return {
    day,
    constant,
    variable,
    count: constant.length + variable.length,
    version: team.version,
    attendanceLocked:
      day === 1 ? team.attendanceDay1Locked : team.attendanceDay2Locked,
  };
}

export async function teamDetail(
  db: Reader,
  team: TeamRow,
): Promise<TeamDetail> {
  const [{ summary, paymentReason }] = await summaries(db, [team]);
  const rows = await rosterRows(db, team.id);
  return {
    ...summary,
    constantsLocked: team.constantsLocked,
    paymentReason,
    rosters: [dayRoster(team, rows, 1), dayRoster(team, rows, 2)],
  };
}

export async function getTeamDetail(actor: Me, teamId: string) {
  return getDb().transaction(
    async (tx) => {
      const team = await findTeam(tx, teamId);
      assertReadable(team, actor);
      return teamDetail(tx, team);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function listTeams(actor: Me, status?: Approval, page?: ListPage) {
  requireRole(actor, "ADMIN");
  return getDb().transaction(
    async (tx) => {
      const rows = await tx
        .select()
        .from(teams)
        .where(
          and(
            isNull(teams.archivedAt),
            status ? eq(teams.approvalStatus, status) : undefined,
          ),
        )
        .orderBy(asc(teams.name), asc(teams.id))
        .limit(page?.take ?? 2147483647)
        .offset(page?.offset ?? 0);
      return teamSummaries(tx, rows);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function registerTeam(identityId: string, name: string) {
  try {
    return await getDb().transaction(async (tx) => {
      await tx.execute(
        sql`insert into app_users (id, role) values (${identityId}, 'REP') on conflict do nothing`,
      );
      const [account] = await tx
        .select()
        .from(appUsers)
        .where(eq(appUsers.id, identityId))
        .for("update");
      if (account.role !== "REP" || !account.isActive)
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Registration is unavailable for this account.",
        );
      const [existing] = await tx
        .select()
        .from(teams)
        .where(eq(teams.representativeId, identityId));
      if (existing) {
        if (
          existing.archivedAt ||
          existing.name.toLowerCase() !== name.toLowerCase()
        )
          throw new ApiError(
            409,
            "DUPLICATE_RESOURCE",
            "This account already has a registration.",
          );
        return { teamId: existing.id, approvalStatus: existing.approvalStatus };
      }
      const [team] = await tx
        .insert(teams)
        .values({ name, representativeId: identityId })
        .returning();
      return { teamId: team.id, approvalStatus: team.approvalStatus };
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ApiError(
        409,
        "DUPLICATE_RESOURCE",
        "Registration could not be completed. Contact the organizers if you need help.",
      );
    throw error;
  }
}

export async function createTeam(
  actor: Me,
  name: string,
  representativeId: string,
) {
  requireRole(actor, "ADMIN");
  try {
    return await getDb().transaction(async (tx) => {
      await lockActor(tx, actor);
      const identity = await providerIdentity(tx, representativeId);
      if (identity.id !== representativeId)
        throw new ApiError(404, "NOT_FOUND", "Identity not found.");
      await tx.execute(
        sql`insert into app_users (id, role) values (${representativeId}, 'REP') on conflict do nothing`,
      );
      const [account] = await tx
        .select()
        .from(appUsers)
        .where(eq(appUsers.id, representativeId))
        .for("update");
      if (account.role !== "REP" || !account.isActive)
        throw new ApiError(
          409,
          "DUPLICATE_RESOURCE",
          "Representative account is unavailable.",
        );
      const [team] = await tx
        .insert(teams)
        .values({ name, representativeId })
        .returning();
      return (await teamSummaries(tx, [team]))[0];
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ApiError(
        409,
        "DUPLICATE_RESOURCE",
        "A team with that name or representative already exists.",
      );
    throw error;
  }
}

export async function updateTeam(
  actor: Me,
  teamId: string,
  name: string,
  version: number,
) {
  try {
    return await getDb().transaction(async (tx) => {
      const team = await lockTeam(tx, actor, teamId, version);
      if (actor.role === "REP" && name !== team.name)
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Ask an administrator to change your approved club name.",
        );
      if (team.name === name) return (await teamSummaries(tx, [team]))[0];
      const [updated] = await tx
        .update(teams)
        .set({ name, version: team.version + 1, updatedAt: new Date() })
        .where(eq(teams.id, teamId))
        .returning();
      return (await teamSummaries(tx, [updated]))[0];
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ApiError(
        409,
        "DUPLICATE_RESOURCE",
        "A team with that name already exists.",
      );
    throw error;
  }
}

export async function reviewApproval(
  actor: Me,
  teamId: string,
  status: "APPROVED" | "REJECTED",
  reason: string | undefined,
  version: number,
) {
  requireRole(actor, "ADMIN");
  return getDb().transaction(async (tx) => {
    await lockEvent(tx, actor);
    const team = await lockTeam(tx, actor, teamId, version);
    const [updated] = await tx
      .update(teams)
      .set({
        approvalStatus: status,
        approvalReason: reason ?? null,
        approvalReviewedBy: actor.id,
        approvalReviewedAt: new Date(),
        version: team.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(teams.id, teamId))
      .returning();
    return (await teamSummaries(tx, [updated]))[0];
  });
}

export async function archiveTeam(actor: Me, teamId: string, version: number) {
  requireRole(actor, "ADMIN");
  await getDb().transaction(async (tx) => {
    await lockEvent(tx, actor);
    const team = await lockTeam(tx, actor, teamId, version);
    await tx
      .update(teams)
      .set({
        archivedAt: new Date(),
        updatedAt: new Date(),
        version: team.version + 1,
      })
      .where(eq(teams.id, teamId));
  });
}

async function resolveMember(
  tx: Transaction,
  teamId: string,
  input: MemberInput,
): Promise<Member> {
  if ("existingMemberId" in input) {
    const [member] = await tx
      .select()
      .from(members)
      .where(
        and(eq(members.id, input.existingMemberId), eq(members.teamId, teamId)),
      );
    if (!member) throw new ApiError(404, "NOT_FOUND", "Member not found.");
    return { id: member.id, name: member.name, version: member.version };
  }
  const [existing] = await tx
    .select()
    .from(members)
    .where(
      and(
        eq(members.teamId, teamId),
        sql`lower(${members.name}) = lower(${input.name})`,
      ),
    );
  if (existing)
    return { id: existing.id, name: existing.name, version: existing.version };
  const [created] = await tx
    .insert(members)
    .values({ teamId, name: input.name })
    .returning();
  return { id: created.id, name: created.name, version: created.version };
}

export async function putConstants(
  actor: Me,
  teamId: string,
  inputs: MemberInput[],
  version: number,
) {
  return getDb().transaction(async (tx) => {
    const team = await lockTeam(tx, actor, teamId, version);
    if (
      actor.role === "REP" &&
      (team.constantsLocked ||
        team.attendanceDay1Locked ||
        team.attendanceDay2Locked)
    ) {
      throw new ApiError(
        409,
        "CONSTANT_LOCKED",
        "The constant roster is locked.",
      );
    }
    const ids = inputs.flatMap((input) =>
      "existingMemberId" in input ? [input.existingMemberId] : [],
    );
    const names = inputs.flatMap((input) =>
      "name" in input ? [input.name] : [],
    );
    const existing = await tx
      .select({
        id: members.id,
        name: members.name,
        version: members.version,
        normalized: sql<string>`lower(${members.name})`,
      })
      .from(members)
      .where(
        and(
          eq(members.teamId, teamId),
          or(
            ids.length ? inArray(members.id, ids) : undefined,
            names.length
              ? sql`lower(${members.name}) in (${sql.join(
                  names.map((name) => sql`lower(${name})`),
                  sql`, `,
                )})`
              : undefined,
          ),
        ),
      );
    const normalized = names.length
      ? (
          await tx.execute<{ name: string; normalized: string }>(
            sql`select name, lower(name) as normalized from unnest(array[${sql.join(
              names.map((name) => sql`${name}::text`),
              sql`, `,
            )}]) as n(name)`,
          )
        ).rows
      : [];
    const byId = new Map(existing.map((member) => [member.id, member]));
    const byName = new Map(
      existing.map((member) => [member.normalized, member]),
    );
    const normalization = new Map(
      normalized.map((entry) => [entry.name, entry.normalized]),
    );
    if (ids.some((id) => !byId.has(id)))
      throw new ApiError(404, "NOT_FOUND", "Member not found.");
    const missing = new Map(
      normalized
        .filter((entry) => !byName.has(entry.normalized))
        .map((entry) => [entry.normalized, entry.name]),
    );
    if (missing.size) {
      const inserted = await tx
        .insert(members)
        .values([...missing.values()].map((name) => ({ teamId, name })))
        .returning({
          id: members.id,
          name: members.name,
          version: members.version,
          normalized: sql<string>`lower(${members.name})`,
        });
      for (const member of inserted) byName.set(member.normalized, member);
    }
    const selected: Member[] = inputs.map((input) =>
      "existingMemberId" in input
        ? byId.get(input.existingMemberId)!
        : byName.get(normalization.get(input.name)!)!,
    );
    if (new Set(selected.map((member) => member.id)).size !== FIXED_MEMBERS)
      throw new ApiError(
        422,
        "VALIDATION_ERROR",
        "Choose four distinct constant members.",
      );
    const rows = await rosterRows(tx, teamId);
    if (
      rows.some(
        (row) =>
          row.day !== 0 && selected.some((member) => member.id === row.id),
      )
    )
      throw new ApiError(
        409,
        "ROSTER_LIMIT",
        "A constant member cannot also be a variable member.",
      );
    const existingConstants = rows.filter((row) => row.day === 0);
    if (
      team.constantsLocked &&
      existingConstants.length === FIXED_MEMBERS &&
      existingConstants.every((row) =>
        selected.some((member) => member.id === row.id),
      )
    )
      return teamDetail(tx, team);
    await tx
      .delete(roster)
      .where(and(eq(roster.teamId, teamId), eq(roster.day, 0)));
    await tx
      .insert(roster)
      .values(
        selected.map((member) => ({ teamId, memberId: member.id, day: 0 })),
      );
    const [updated] = await tx
      .update(teams)
      .set({
        constantsLocked: true,
        version: team.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(teams.id, teamId))
      .returning();
    return teamDetail(tx, updated);
  });
}

function checkRosterDay(team: TeamRow, actor: Me, day: Day) {
  if (
    actor.role === "REP" &&
    (day === 1 ? team.attendanceDay1Locked : team.attendanceDay2Locked)
  ) {
    throw new ApiError(
      409,
      "HISTORY_CONFLICT",
      "Attendance has begun. Ask an administrator for a correction.",
    );
  }
}

export async function changeVariable(
  actor: Me,
  teamId: string,
  day: Day,
  version: number,
  memberId?: string,
  replacement?: MemberInput,
) {
  return getDb().transaction(async (tx) => {
    const team = await lockTeam(tx, actor, teamId, version);
    checkRosterDay(team, actor, day);
    const rows = await rosterRows(tx, teamId);
    const variables = rows.filter((row) => row.day === day);
    if (memberId && !variables.some((row) => row.id === memberId))
      throw new ApiError(
        404,
        "NOT_FOUND",
        "Variable member not found on this day.",
      );
    if (!memberId && variables.length >= VARIABLE_LIMIT)
      throw new ApiError(
        409,
        "ROSTER_LIMIT",
        "This day already has four variable members.",
      );
    if (replacement) {
      const replacementMember = await resolveMember(tx, teamId, replacement);
      if (replacementMember.id === memberId) return dayRoster(team, rows, day);
      if (
        rows.some(
          (row) =>
            row.id === replacementMember.id &&
            (row.day === 0 || row.day === day),
        )
      ) {
        throw new ApiError(
          409,
          "ROSTER_LIMIT",
          "This member is already on the day roster.",
        );
      }
      await tx
        .insert(roster)
        .values({ teamId, memberId: replacementMember.id, day });
    }
    if (memberId)
      await tx
        .delete(roster)
        .where(
          and(
            eq(roster.teamId, teamId),
            eq(roster.memberId, memberId),
            eq(roster.day, day),
          ),
        );
    await bumpTeam(tx, team);
    return dayRoster(
      { ...team, version: team.version + 1 },
      await rosterRows(tx, teamId),
      day,
    );
  });
}

export async function updateMember(
  actor: Me,
  teamId: string,
  memberId: string,
  name: string,
  version: number,
): Promise<Member> {
  requireRole(actor, "ADMIN");
  return getDb().transaction(async (tx) => {
    const team = await lockTeam(tx, actor, teamId);
    const [member] = await tx
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.teamId, teamId)))
      .for("update");
    if (!member) throw new ApiError(404, "NOT_FOUND", "Member not found.");
    checkVersion(member.version, version);
    const duplicate = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.teamId, teamId),
          sql`lower(${members.name}) = lower(${name})`,
          sql`${members.id} <> ${memberId}`,
        ),
      );
    if (duplicate.length)
      throw new ApiError(
        409,
        "DUPLICATE_RESOURCE",
        "A member with that name already exists.",
      );
    const [updated] = await tx
      .update(members)
      .set({ name, version: member.version + 1, updatedAt: new Date() })
      .where(eq(members.id, memberId))
      .returning();
    await bumpTeam(tx, team);
    return { id: updated.id, name: updated.name, version: updated.version };
  });
}
