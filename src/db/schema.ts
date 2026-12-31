import { sql } from "drizzle-orm";
import {
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgPolicy,
  text,
  timestamp,
  boolean,
  uuid,
  check,
  foreignKey,
  primaryKey,
  unique,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import {
  approvalStatuses,
  roles,
  type Role,
  type StaffPermission,
} from "@/contracts/models";

export const roleEnum = pgEnum("app_role", roles);
export const approvalEnum = pgEnum("approval_status", approvalStatuses);
export const paymentEnum = pgEnum("payment_status", [
  "PENDING",
  "VERIFIED",
  "REJECTED",
]);

// Neon owns credentials and sessions in neon_auth. These rows control Club Wars access only.
export const appUsers = pgTable(
  "app_users",
  {
    id: text("id").primaryKey(),
    role: roleEnum("role").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    permissions: text("permissions")
      .array()
      .$type<StaffPermission[]>()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    staffVersion: integer("staff_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("app_users_role_active").on(table.role, table.isActive),
    check(
      "staff_permissions_valid",
      sql`${table.permissions} <@ ARRAY['PAYMENTS','ATTENDANCE','JUDGING']::text[] and ( ${table.role}::text = 'STAFF' or cardinality(${table.permissions}) = 0) and ${table.staffVersion} >= 1`,
    ),
    pgPolicy("app_users_read", {
      for: "select",
      to: "public",
      using: sql`true`,
    }),
    pgPolicy("app_users_register", {
      for: "insert",
      to: "public",
      withCheck: sql`${table.role}::text in ('REP', 'JUDGE', 'STAFF') and ${table.isActive} = true`,
    }),
    pgPolicy("app_users_activity", {
      for: "update",
      to: "public",
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
).enableRLS();

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    representativeId: text("representative_id")
      .notNull()
      .unique()
      .references(() => appUsers.id, { onDelete: "restrict" }),
    approvalStatus: approvalEnum("approval_status")
      .notNull()
      .default("PENDING"),
    approvalReason: text("approval_reason"),
    approvalReviewedBy: text("approval_reviewed_by").references(
      () => appUsers.id,
    ),
    approvalReviewedAt: timestamp("approval_reviewed_at", {
      withTimezone: true,
    }),
    logoKey: text("logo_key"),
    constantsLocked: boolean("constants_locked").notNull().default(false),
    attendanceDay1Locked: boolean("attendance_day_1_locked")
      .notNull()
      .default(false),
    attendanceDay2Locked: boolean("attendance_day_2_locked")
      .notNull()
      .default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // Maintained by the public-team metadata trigger in migration 0006.
    publicChangedAt: timestamp("public_changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("teams_name_unique").on(sql`lower(${table.name})`),
    index("teams_updated_at").on(table.updatedAt),
    index("teams_approval_status").on(table.approvalStatus),
    check("teams_version_positive", sql`${table.version} >= 1`),
  ],
);

export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("member_team_identity").on(table.teamId, table.id),
    uniqueIndex("member_team_name_unique").on(
      table.teamId,
      sql`lower(${table.name})`,
    ),
    check("members_version_positive", sql`${table.version} >= 1`),
  ],
);

// Day zero holds the four fixed members. Migration 0009 checks each day’s
// variable limit, the constant lock and role overlap at transaction commit.
export const roster = pgTable(
  "roster",
  {
    teamId: uuid("team_id").notNull(),
    memberId: uuid("member_id").notNull(),
    day: integer("day").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.memberId, table.day] }),
    foreignKey({
      columns: [table.teamId, table.memberId],
      foreignColumns: [members.teamId, members.id],
    }).onDelete("restrict"),
    check("roster_day_valid", sql`${table.day} in (0, 1, 2)`),
    index("roster_team_day").on(table.teamId, table.day),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    evidenceKey: text("evidence_key").notNull().unique(),
    status: paymentEnum("status").notNull().default("PENDING"),
    reviewedBy: text("reviewed_by").references(() => appUsers.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reason: text("reason"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("payments_team_created").on(table.teamId, table.createdAt),
    index("payments_status").on(table.status),
    uniqueIndex("payments_one_current_per_team")
      .on(table.teamId)
      .where(sql`${table.status} in ('PENDING', 'VERIFIED')`),
    check("payments_version_positive", sql`${table.version} >= 1`),
  ],
);

export const registrationLimits = pgTable(
  "registration_limits",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [index("registration_limits_window_start").on(table.windowStart)],
);

export const attendanceStatusEnum = pgEnum("attendance_status", [
  "PRESENT",
  "ABSENT",
]);

export const attendance = pgTable(
  "attendance",
  {
    teamId: uuid("team_id").notNull(),
    memberId: uuid("member_id").notNull(),
    day: integer("day").notNull(),
    memberName: text("member_name").notNull(),
    status: attendanceStatusEnum("status"),
    markedBy: text("marked_by").references(() => appUsers.id),
    markedAt: timestamp("marked_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.memberId, table.day] }),
    foreignKey({
      columns: [table.teamId, table.memberId],
      foreignColumns: [members.teamId, members.id],
    }).onDelete("restrict"),
    check("attendance_day_valid", sql`${table.day} in (1, 2)`),
    index("attendance_day_team").on(table.day, table.teamId),
  ],
);

export const eventSettings = pgTable(
  "event_settings",
  {
    id: integer("id").primaryKey().default(1),
    leaderboardPublic: boolean("leaderboard_public").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [check("event_settings_singleton", sql`${table.id} = 1`)],
);

export const rounds = pgTable(
  "rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    order: integer("order").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    version: integer("version").notNull().default(1),
    changedBy: text("changed_by").references(() => appUsers.id),
    incompleteCloseReason: text("incomplete_close_reason"),
    incompleteCloseMissingCount: integer("incomplete_close_missing_count"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("round_order_unique").on(table.order),
    check("rounds_order_positive", sql`${table.order} > 0`),
    check("rounds_version_positive", sql`${table.version} >= 1`),
    check(
      "round_incomplete_close_valid",
      sql`(${table.incompleteCloseReason} is null and ${table.incompleteCloseMissingCount} is null) or (${table.incompleteCloseReason} is not null and length(trim(${table.incompleteCloseReason})) between 1 and 500 and ${table.incompleteCloseMissingCount} is not null and ${table.incompleteCloseMissingCount} > 0 and not ${table.isActive})`,
    ),
    index("rounds_updated_at").on(table.updatedAt),
    uniqueIndex("only_one_active_round")
      .on(table.isActive)
      .where(sql`${table.isActive} = true`),
  ],
);

export const criteria = pgTable(
  "criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => rounds.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    maxScoreHundredths: integer("max_score_hundredths").notNull(),
    order: integer("order").notNull(),
  },
  (table) => [
    unique("criterion_round_identity").on(table.roundId, table.id),
    unique("criterion_round_identity_maximum").on(
      table.roundId,
      table.id,
      table.maxScoreHundredths,
    ),
    unique("criteria_order_unique").on(table.roundId, table.order),
    uniqueIndex("criteria_round_name_unique").on(
      table.roundId,
      sql`lower(${table.name})`,
    ),
    check("criterion_max_positive", sql`${table.maxScoreHundredths} > 0`),
    check("criteria_order_positive", sql`${table.order} > 0`),
  ],
);

export const judgeAssignments = pgTable(
  "judge_assignments",
  {
    teamId: uuid("team_id")
      .primaryKey()
      .references(() => teams.id, { onDelete: "restrict" }),
    judgeId: text("judge_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "restrict" }),
    assignedBy: text("assigned_by").references(() => appUsers.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("assignments_judge").on(table.judgeId)],
);

export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    judgeId: text("judge_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "restrict" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    roundId: uuid("round_id")
      .notNull()
      .references(() => rounds.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("evaluation_judge_team_round_unique").on(
      table.judgeId,
      table.teamId,
      table.roundId,
    ),
    unique("evaluation_round_identity").on(table.roundId, table.id),
    index("evaluation_round_team").on(table.roundId, table.teamId),
    index("evaluations_team").on(table.teamId),
    index("evaluations_updated_at").on(table.updatedAt),
    check("evaluations_version_positive", sql`${table.version} >= 1`),
  ],
);

export const criterionScores = pgTable(
  "criterion_scores",
  {
    evaluationId: uuid("evaluation_id").notNull(),
    criterionId: uuid("criterion_id").notNull(),
    roundId: uuid("round_id").notNull(),
    scoreHundredths: integer("score_hundredths").notNull(),
    maxScoreHundredths: integer("max_score_hundredths").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.evaluationId, table.criterionId] }),
    foreignKey({
      columns: [table.roundId, table.evaluationId],
      foreignColumns: [evaluations.roundId, evaluations.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.roundId, table.criterionId, table.maxScoreHundredths],
      foreignColumns: [
        criteria.roundId,
        criteria.id,
        criteria.maxScoreHundredths,
      ],
      name: "score_criterion_maximum_fk",
    })
      .onDelete("restrict")
      .onUpdate("restrict"),
    check("score_nonnegative", sql`${table.scoreHundredths} >= 0`),
    check(
      "score_within_maximum",
      sql`${table.scoreHundredths} <= ${table.maxScoreHundredths}`,
    ),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind")
      .$type<"APPROVAL" | "PAYMENT_REJECTION" | "ANNOUNCEMENT" | "DEADLINE">()
      .notNull(),
    audience: text("audience").$type<"ALL" | Role>().notNull(),
    teamId: uuid("team_id").references(() => teams.id, {
      onDelete: "restrict",
    }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    publishAt: timestamp("publish_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => appUsers.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "notification_kind_valid",
      sql`${table.kind} in ('APPROVAL', 'PAYMENT_REJECTION', 'ANNOUNCEMENT', 'DEADLINE')`,
    ),
    check(
      "notification_audience_valid",
      sql`${table.audience} in ('ALL', 'ADMIN', 'JUDGE', 'REP', 'STAFF')`,
    ),
    check(
      "notification_scope_valid",
      sql`((${table.kind} in ('APPROVAL', 'PAYMENT_REJECTION') and ${table.teamId} is not null and ${table.audience} = 'REP') or (${table.kind} in ('ANNOUNCEMENT', 'DEADLINE') and ${table.teamId} is null and ${table.createdBy} is not null))`,
    ),
    check(
      "notification_deadline_valid",
      sql`((${table.kind} = 'DEADLINE' and ${table.deadlineAt} is not null and ${table.deadlineAt} > ${table.publishAt}) or (${table.kind} <> 'DEADLINE' and ${table.deadlineAt} is null))`,
    ),
    check(
      "notification_text_valid",
      sql`length(trim(${table.title})) between 1 and 120 and length(trim(${table.message})) between 1 and 2000`,
    ),
    index("notifications_publish").on(table.publishAt, table.id),
    index("notifications_team_publish").on(
      table.teamId,
      table.publishAt,
      table.id,
    ),
    index("notifications_audience_publish").on(
      table.audience,
      table.publishAt,
      table.id,
    ),
  ],
);

export const notificationReads = pgTable(
  "notification_reads",
  {
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "restrict" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.notificationId, table.userId] }),
    index("notification_reads_user").on(table.userId, table.notificationId),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Retained IDs are historical snapshots, independent of account lifetime.
    actorId: text("actor_id"),
    actorRole: text("actor_role").$type<Role>(),
    action: text("action").$type<"INSERT" | "UPDATE" | "DELETE">().notNull(),
    resource: text("resource").notNull(),
    resourceId: text("resource_id").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    transactionId: text("transaction_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "audit_actor_valid",
      sql`((${table.actorId} is null and ${table.actorRole} is null) or (${table.actorId} is not null and ${table.actorRole} is not null and ${table.actorRole} in ('ADMIN', 'JUDGE', 'REP', 'STAFF')))`,
    ),
    check(
      "audit_action_valid",
      sql`((${table.action} = 'INSERT' and ${table.before} is null and ${table.after} is not null) or (${table.action} = 'UPDATE' and ${table.before} is not null and ${table.after} is not null) or (${table.action} = 'DELETE' and ${table.before} is not null and ${table.after} is null))`,
    ),
    check(
      "audit_resource_valid",
      sql`length(${table.resource}) > 0 and length(${table.resourceId}) > 0 and length(${table.transactionId}) > 0`,
    ),
    index("audit_events_created").on(table.createdAt, table.id),
    index("audit_events_actor_created").on(
      table.actorId,
      table.createdAt,
      table.id,
    ),
    index("audit_events_resource_created").on(
      table.resource,
      table.createdAt,
      table.id,
    ),
    index("audit_events_resource_id_created").on(
      table.resource,
      table.resourceId,
      table.createdAt,
      table.id,
    ),
    index("audit_events_transaction").on(table.transactionId),
  ],
);
