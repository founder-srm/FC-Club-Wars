# Database

[Schema](../src/db/schema.ts) is the authoritative Drizzle definition. The application uses PostgreSQL on Neon. The checked-in migrations define application tables and triggers. Neon Auth manages its own identity and session schema separately.

## Connection and query pattern

[src/db/index.ts](../src/db/index.ts) exposes server-only `getDb()`. It lazily creates a global node-postgres Pool with `max: 5` per process, then returns a Drizzle instance with the schema. Runtime uses `DATABASE_URL`, while [drizzle.config.ts](../drizzle.config.ts) and [provision.ts](../scripts/provision.ts) use `DATABASE_URL_UNPOOLED`. Lazy initialization allows build and unit tests to run without configured service connections.

Drizzle uses camelCase TypeScript properties mapped to snake_case SQL columns. DTOs in [models.ts](../src/contracts/models.ts) are separate from row types such as `typeof teams.$inferSelect`. Use `eq`, `and`, parameterized tagged `sql` and transactions. A managed identity has a text ID; event entities use generated UUIDs. All timestamps are PostgreSQL timestamptz, serialized as ISO strings where exposed.

## Relationships

```mermaid
erDiagram
    APP_USERS ||--o| TEAMS : represents
    TEAMS ||--o{ MEMBERS : owns
    MEMBERS ||--o{ ROSTER : belongs
    MEMBERS ||--o{ ATTENDANCE : snapshot
    TEAMS ||--o{ PAYMENTS : submits
    APP_USERS ||--o{ JUDGE_ASSIGNMENTS : judges
    TEAMS ||--o| JUDGE_ASSIGNMENTS : assigned
    APP_USERS ||--o{ EVALUATIONS : submits
    TEAMS ||--o{ EVALUATIONS : receives
    ROUNDS ||--o{ CRITERIA : contains
    ROUNDS ||--o{ EVALUATIONS : evaluated
    EVALUATIONS ||--o{ CRITERION_SCORES : contains
    CRITERIA ||--o{ CRITERION_SCORES : measures
```

`registration_limits` and singleton `event_settings` are independent operational tables. Reviewer/marker/change actor FKs also point to `app_users` and are omitted in the diagram for readability.

## Schema reference

Columns below use SQL names. All fields are required unless marked nullable; all UUID primary entity IDs default to random UUID. Timestamp defaults of **now** and resource version default **1** apply as noted.

### Identity and teams

| Table                 | Fields and constraints                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_users`           | `id` text PK (provider ID), `role` app_role, `is_active` boolean default true, `created_at`, `updated_at` default now.                                                                                                                                                                                                                                                                                                                                           |
| `teams`               | `id` UUID PK, `name` text unique by lower(name), `representative_id` text unique FK app_users (restrict), `approval_status` approval_status default PENDING, nullable `approval_reason`, `approval_reviewed_by` FK app_users, `approval_reviewed_at`, `logo_key`, `archived_at`; boolean `constants_locked`, `attendance_day_1_locked`, `attendance_day_2_locked` default false; `version` integer default 1, timestamps `created_at`, `updated_at` default now. |
| `members`             | `id` UUID PK, `team_id` FK teams restrict, `name` text, `version` default 1, `created_at`, `updated_at` default now; unique (team_id,id) for composite FKs.                                                                                                                                                                                                                                                                                                      |
| `roster`              | `team_id`, `member_id` UUID, `day` integer; composite PK (team_id,member_id,day), composite FK (team_id,member_id) to members restrict, check day IN (0,1,2), index (team_id,day). Day zero is the shared constant roster.                                                                                                                                                                                                                                       |
| `payments`            | `id` UUID PK, `team_id` FK teams restrict, `evidence_key` text unique, `status` payment_status default PENDING, nullable `reviewed_by` FK app_users, `reviewed_at`, `reason`; `version` default 1, `created_at` default now; indexes (team_id,created_at), status.                                                                                                                                                                                               |
| `registration_limits` | `key` text PK, `window_start` timestamptz, `count` integer. Stores hashed normalized-email, trusted-client-IP and upload attempt buckets. A window index supports bounded opportunistic deletion of buckets older than one day; the obsolete global key is no longer consulted.                                                                                                                                                                                  |

Managed `neon_auth."user"` is queried by authorized provisioning/listing for `id`, `name`, `email`. There is no app migration or FK to Neon-managed tables. Role enum is ADMIN/JUDGE/REP/STAFF; approval enum is PENDING/APPROVED/REJECTED; payment enum is PENDING/VERIFIED/REJECTED. NOT_SUBMITTED is a computed DTO value.

### Event and scoring

| Table               | Fields and constraints                                                                                                                                                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attendance`        | `team_id`, `member_id` UUID, `day` integer (1 or 2), `member_name` text snapshot, nullable `status` attendance_status (PRESENT/ABSENT), `marked_by` FK app_users, `marked_at`; composite PK (team_id,member_id,day), composite same-team FK to members restrict, index (day,team_id). Null status projects to UNMARKED. |
| `event_settings`    | `id` integer PK/default 1 with check id=1, `leaderboard_public` boolean default false, `updated_at` default now. Singleton row provides a transaction lock.                                                                                                                                                             |
| `rounds`            | `id` UUID PK, `name` text, `order` integer unique, `is_active` boolean default false with partial unique index on true, `version` default 1, nullable `changed_by` FK app_users, `updated_at` default now.                                                                                                              |
| `criteria`          | `id` UUID PK, `round_id` FK rounds restrict, `name` text, `max_score_hundredths` positive integer, `order` integer; unique (round_id,id), unique (round_id,order).                                                                                                                                                      |
| `judge_assignments` | `team_id` UUID PK/FK teams restrict, `judge_id` text FK app_users restrict, nullable `assigned_by` FK app_users, `assigned_at` default now, index judge_id. Each team has at most one assigned judge.                                                                                                                   |
| `evaluations`       | `id` UUID PK, `judge_id` FK app_users restrict, `team_id` FK teams restrict, `round_id` FK rounds restrict, `version` default 1, `submitted_at`, `updated_at` default now; unique (judge_id,team_id,round_id), unique (round_id,id), index (round_id,team_id).                                                          |
| `criterion_scores`  | `evaluation_id`, `criterion_id`, `round_id` UUID, `score_hundredths` nonnegative integer, `max_score_hundredths` integer; PK (evaluation_id,criterion_id); composite FKs (round_id,evaluation_id) and (round_id,criterion_id,max_score_hundredths) enforce same-round identity and matching maximum.                    |

### Notifications and audit

| Table                | Fields and constraints                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notifications`      | UUID primary key, kind, audience, nullable team FK, title/message, publication and optional deadline timestamps, nullable creator FK, creation timestamp. Checks enforce allowed team/audience combinations and deadline ordering. Indexes support publication and team lookup. |
| `notification_reads` | Composite primary key `(notification_id, user_id)`, foreign keys to notification and app account, read timestamp. Each account has at most one receipt per notification.                                                                                                        |
| `audit_events`       | UUID primary key, nullable actor ID and role, action, resource and resource ID, nullable JSONB before/after, transaction ID and creation timestamp. Indexes support chronology, actor, resource and transaction filters. Actor IDs are retained as historical values.           |

Migration 0007 adds database triggers for approval and payment rejection notifications, and audit triggers for application-owned business tables. Audit records use transaction-local actor context set by `lockActor`. Trigger writes share the original transaction and roll back with it. Explicit field projections omit credential data and private object keys. Runtime users can read audit events but cannot insert, update, delete or truncate them. The trigger functions are owned by the migration role, run with a fixed search path and have public execution revoked. Existing records are preserved without simulated historical notifications or audit entries. See [business logic](BUSINESS_LOGIC.md) for visibility and captured changes.

## Integrity and concurrency

Database constraints backstop unique club/rep registration, correct day values, cross-team membership, one active round, unique assignments and criterion-round references. Services enforce attendance immutability, approved team eligibility and submission of every criterion exactly once. Case-insensitive member matching and score maximums also have database constraints. Read [business logic](BUSINESS_LOGIC.md) before modifying these tables directly.

[access.ts](../src/server/services/access.ts) defines the transaction type and helpers.

- `lockActor(tx, actor)` rechecks app role and active flag using a shared lock.
- `lockTeam(tx, actor, teamId, version?)` locks the actor then team FOR UPDATE, rejects archived or unowned teams, checks approval for reps and version where supplied.
- `lockEvent(tx, actor)` locks the singleton seeded by migration FOR UPDATE (admin) or FOR SHARE (scoring), then checks the actor. A missing singleton is an initialization error.
- `bumpTeam` increments the team version and timestamp. `checkVersion` maps mismatch to HTTP 409.
- `isUniqueViolation` recognizes PostgreSQL 23505 for domain-specific duplicate errors.

Migration 0009 adds deferred constraints on roster changes and the team lock flag. At commit, a locked team must have exactly four fixed members on day zero and an unlocked team must have none. Days one and two each allow up to four variable members. They can differ completely or overlap, but a fixed member cannot also be a variable. Deferring the checks allows atomic replacements.

The migration locks teams and rosters against writes while validating existing records, including archived teams. A conflict aborts the migration with SQLSTATE 23514 and the team ID. Review that team before retrying. The migration never removes members or changes attendance snapshots.

For example, roster capacity must be checked inside the same team-locked transaction as the insert; separate count and insert requests would race. Preserve lock order and use the shared transaction when calling helpers.

## Additional integrity constraints

Migrations 0005–0006 add database enforcement for existing service rules. All versioned records require version at least one; round and criterion orders must be positive; criterion names are case-insensitively unique within a round; and only one pending or verified payment may exist per team. Rejected evidence remains historical. Indexes support evaluation lookups by team and account/team status filters.

Each criterion score stores the authoritative `max_score_hundredths` alongside the score. The composite foreign key `(round_id, criterion_id, max_score_hundredths)` references the criterion identity and maximum, and a check requires the score to be within that maximum. The migration populates the new column from existing criterion rows before enforcing the constraints. Maxima cannot be altered while scores reference them. This preserves the existing freeze-after-scoring policy, including concurrent direct database writes.

`teams.public_changed_at` is maintained by the `teams_public_timestamp` trigger only when a club name, logo, approval or archival field changes. The leaderboard includes this timestamp only for eligible teams. Private roster, attendance and payment writes still update `teams.updated_at` and the team version independently.

## Delegated access and round closure

Migration 0008 extends `app_users` with `permissions` (text array, allowed values PAYMENTS/ATTENDANCE/JUDGING, default empty) and `staff_version` (positive integer, default 1). Only STAFF can hold explicit permissions. The account-insert policy allows STAFF creation through the restricted runtime alongside REP/JUDGE, while ADMIN insertion remains denied. The runtime grant script adds column-scoped permission insertion/update and staff-version update; role updates and explicit staff-version insertion remain denied. Existing accounts get empty explicit grants and retain their legacy implicit access.

`rounds.incomplete_close_reason` and `incomplete_close_missing_count` are nullable paired fields, populated only on inactive incomplete overrides. The migration updates the audit function/actor checks to include STAFF and the new columns, and extends notification audiences to STAFF. Existing data and audit history remain intact. The event singleton is locked exclusively for closure, eligibility/assignment changes and staff permission edits, and shared for scoring. Completion counts are calculated at transaction time, with no denormalized completion state.

## Migrations

| Existing migration                                                                                    | Scope                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [0000_silly_bastion.sql](../drizzle/0000_silly_bastion.sql)                                           | App roles and teams foundation                                                                                                             |
| [0001_registration_teams.sql](../drizzle/0001_registration_teams.sql)                                 | Registration, members, roster, payments and related team state                                                                             |
| [0002_event_operations.sql](../drizzle/0002_event_operations.sql)                                     | Attendance, event settings, rounds, assignments and scores                                                                                 |
| [0003_certain_captain_stacy.sql](../drizzle/0003_certain_captain_stacy.sql)                           | Add updated_at indexes on teams, rounds and evaluations for leaderboard metadata                                                           |
| [0004_smiling_random.sql](../drizzle/0004_smiling_random.sql)                                         | Account insert RLS, same-team member-name unique index and expired-rate-limit window index                                                 |
| [0005_review_constraints.sql](../drizzle/0005_review_constraints.sql)                                 | Positive versions/orders, current payment and criterion-name uniqueness, score maximum backfill/FK and supporting indexes                  |
| [0006_leaderboard_public_metadata.sql](../drizzle/0006_leaderboard_public_metadata.sql)               | Public-field timestamp and update trigger for team leaderboard metadata                                                                    |
| [0007_recovery_notifications_audit.sql](../drizzle/0007_recovery_notifications_audit.sql)             | Notification inbox and read receipts, transition triggers, centralized transactional audit log and protected trigger functions.            |
| [0008_staff_permissions_round_completion.sql](../drizzle/0008_staff_permissions_round_completion.sql) | Delegated staff role and permissions, versioned access changes, completion override metadata, audit projections and notification audience. |
| [0009_team_roster_limits.sql](../drizzle/0009_team_roster_limits.sql) | Validate existing rosters and enforce fixed membership and per-day variable limits at commit. |

Drizzle stores generated migration metadata in [drizzle/meta/](../drizzle/meta/) and applied records in `drizzle.__drizzle_migrations`. Migration 0002 inserts the initial private event settings row. Migration files already applied to an environment are immutable history. The [release check](../scripts/release-check.ts) verifies exact SQL hashes and journal ordering.

### Development branch workflow

1. Coordinate with Aarush (schema owner) on the model and migration impact.
2. Create an isolated Neon branch with branch-appropriate data access, Auth endpoint and storage configuration. Protect production data and use synthetic datasets for development.
3. Select the dedicated Doppler config and check target branch metadata and role before migration.
4. Edit `schema.ts`, generate SQL with `pnpm db:generate`, inspect SQL, snapshot and journal for destructive changes and review data migration/backfill.
5. Apply first to a fresh disposable local database using the direct URL, run seed and integration checks, then apply to the approved development or staging branch using `doppler run -- pnpm db:migrate`.
6. Review grants for new tables and run preflight on the chosen inactive event environment. Include the schema/change history with the application release.

Neon branch resources require their own connection settings and Auth configuration. Consult [Neon branching](https://neon.com/docs/introduction/branching) and [Neon Auth](https://neon.com/docs/auth/quick-start/nextjs-api-only). The shared development branch has migrations 0000–0009 and the restricted runtime grants applied. All ten migration hashes, the deferred `team_roster_limits` / `team_constant_lock` triggers (with `PUBLIC` execution revoked), and restricted runtime privileges are verified on `development`. Apply and verify the same migration history and grants independently in approved staging and production environments. The default main branch was reserved for approved release in the `club-wars-implementation-plan/phases/P05_P06_INTEGRATION_RELEASE_HANDOFF.md`.

## Runtime database role

[scripts/grant-runtime-role.sql](../scripts/grant-runtime-role.sql) is run by an authorized migration owner after creating a separate LOGIN role without schema owner or neon_superuser membership. It grants only the operations needed on application tables and selects on three managed identity columns. It denies runtime schema creation, role updates, direct administrative account insertion and deletion/truncation of retained records. App account insertion is column-scoped and row-level security permits only active REP/JUDGE/STAFF inserts for non-owner runtime roles. Rate-limit deletion is explicitly permitted for expired bucket cleanup. Reapply the grant script after all migrations, including 0008, before enabling the new runtime code. The notification tables require SELECT and INSERT, and the audit table requires only SELECT for the runtime role. Before migrating existing data through 0005, review duplicate member/criterion names, multiple current payments, nonpositive versions/orders and scores exceeding maxima. The migration fails transactionally if existing data violates the invariants. Coordinate deployment of the new scoring code with 0005 because writes require the new maximum column. For example, once the authorized role and a direct connection are supplied to psql:

```sh
psql --set=runtime_role=club_wars_runtime --file=scripts/grant-runtime-role.sql
```

This example expects psql connection context already established for the correct branch. Apply grants after migrations, and provision the runtime URL separately. The application must still enforce actor access; SQL grants alone cannot implement row-level business authorization. Review [deployment](DEPLOYMENT.md) for operational migration and recovery guidance.
