# Business logic

This document describes current service behavior. Development choices for unresolved event policy were authorized provisionally by Rudransh. The `club-wars-implementation-plan/06_DECISIONS.md` remains the place to resolve organizer decisions before production. See [project status](PROJECT_STATUS.md) for gaps, [API reference](API_REFERENCE.md) for transports and [database](DATABASE.md) for constraints.

## Registration, team approval and identity (D02, D13, D15)

Registration creates a provider identity and an app REP linked to a team. Team names are unique case-insensitively, including archived records, and a provider ID can represent at most one team. A retry from an existing authorized identity for the same club is idempotent; archived teams cannot be reclaimed. See [authentication](AUTHENTICATION.md) for the signup, rate-limit and recovery flow.

`reviewApproval` in [teams.ts](../src/server/services/teams.ts) allows admins to set APPROVED or REJECTED against the latest team version and records the reviewer and time. Both statuses can be changed again by an admin, and payment review is independent. Approval is required for a representative to manage their team, including upload operations. Archive via `archiveTeam` preserves history and increments the version; the team's rep loses app access. Archived teams are excluded from normal team lists, new evaluations and leaderboard results.

Admins can create a pending team for an existing eligible provider identity, rename it, review approval, adjust members/rosters and archive it. Representatives can update their logo; an attempted club rename through the rep PATCH endpoint is forbidden unless the submitted name is identical to the stored name. The current TeamSummary/TeamDetail types do not expose representative name/email or the approval reason. The only member profile field is name. The administrative representative endpoint exposes the current identity ID and team version and supports transfer to an eligible existing provider identity. The former app account is revoked while all team records and approval status remain unchanged. See [authentication](AUTHENTICATION.md#password-recovery-and-representative-reassignment). Additional member fields remain an organizer decision.

## Two-day rosters (D03, D04)

[teams.ts](../src/server/services/teams.ts) uses member identities and roster memberships rather than duplicating shared constants for each day.

| Rule                      | Implementation                                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Constant members          | `putConstants` accepts exactly four distinct same-team members, stores them under day 0, sets constantsLocked.                                                        |
| Representative lock       | Rep can submit constants once, only before either day's attendance starts. Existing lock or attendance lock returns CONSTANT_LOCKED.                                  |
| Administrative correction | Admin can replace all four constants including after attendance begins, subject to distinctness and variable overlap rules.                                           |
| Variable members          | `changeVariable` enforces at most four per day. Can add, replace, or remove a membership on day 1 or day 2.                                                           |
| Daily cap                 | Four shared constants plus up to four variables => at most eight per day.                                                                                             |
| Identity reuse            | A member can be variable on both days. Constants may not be variable on either day. Duplicate day membership is rejected.                                             |
| Names                     | Providing a name resolves a case-insensitive existing same-team member or creates one. Providing existingMemberId explicitly selects a same-team record.              |
| Admin rename              | `updateMember` uses member version, rejects duplicate names within a team, bumps both member and team versions.                                                       |
| Attendance cutoff         | Representative variable changes for that day are blocked once day attendance starts. Admin roster corrections are permitted and historic attendance snapshots remain. |

Illustrative roster:

| Slot      | Day 1      | Day 2      |
| --------- | ---------- | ---------- |
| Constants | A, B, C, D | A, B, C, D |
| Variables | E, F, G, H | I, J, K, L |
| Count     | 8          | 8          |

With four different variable members each day, the club has twelve distinct people across the event. Reusing a variable member takes one slot on each day they attend. The daily cap is enforced under the same team row lock for every roster change. A variable member removal deletes only the day-specific association; member identity remains available for history/reuse. Replacing a member is an atomic association change, not a rename that might accidentally affect another day. Same-member replacement is a no-op. Before constants are first submitted, the current constant list can be empty; attendance may begin with the available roster, so operators must coordinate roster completion.

The current team detail response includes both days and lock flags. Each update with a required version uses the team version, except admin member-name edits use the member version. Any roster/member changes may invalidate another open team form.

## Logos and payment evidence (D05, D14)

[src/server/storage/images.ts](../src/server/storage/images.ts) validates byte size, actual file signature, supported MIME, decoded pixel limit and single-frame metadata; it normalizes images to WebP, stripping incidental metadata. Logos resize to fit 1024×1024 without upscaling at quality 85; screenshots use lossless WebP when it fits, otherwise high-quality WebP and a bounded dimension fallback. Images and normalized output are capped at 4 MiB. Upload eligibility and rate limits are checked before decoding; writes still recheck in a transaction.

[src/server/storage/objects.ts](../src/server/storage/objects.ts) uploads under random object keys and streams authorized binary data through application endpoints. `uploadLogo` in [payments.ts](../src/server/services/payments.ts) stores the new object first, then updates the team reference under a transaction. It checks references before best-effort deletion of the previous or failed object. Failed cleanup logs a safe message and requires later reconciliation.

Payment workflow:

```mermaid
stateDiagram-v2
    [*] --> NOT_SUBMITTED
    NOT_SUBMITTED --> PENDING: approved rep uploads
    PENDING --> VERIFIED: admin review
    PENDING --> REJECTED: admin review
    REJECTED --> PENDING: rep uploads new evidence
```

- `uploadPayment` checks the latest payment while holding the team lock. Pending or verified evidence cannot be overwritten; rejected evidence permits a new row. Each old screenshot is retained with its review data. A partial unique index guarantees at most one pending or verified payment per team.
- `reviewPayment` locks the team and payment, validates the payment version and current PENDING state, records VERIFIED or REJECTED, optional reason, reviewer and timestamp; it increments both payment and team versions.
- `TeamSummary.paymentStatus` derives from latest payment ordered by creation time then ID. `TeamDetail.paymentReason` is exposed for the latest rejected payment.
- `listPayments` excludes archived teams and lists the available history by status. `readEvidence` permits an admin to retrieve an existing payment by ID including retained archived history.
- `readLogo` checks approved owner, judge assignment or published leaderboard. Admins may read any nonarchived team logo. Unauthorized access gets 404. Raw object keys never appear in DTOs.

There is no payment gateway integration; admin verification concerns the uploaded image. Payment status does not gate scoring/attendance/leaderboard under the current provisional implementation.

## Round and criterion management (D06)

[rounds.ts](../src/server/services/rounds.ts) stores configurable rounds ordered by a unique positive integer. Each round has one or more named criteria, distinct within the round ignoring case, with positive maxima stored as integer hundredths. A round starts inactive.

`setRoundActive` uses the singleton event lock. Activation requires the target version and expected active-round ID/version. Activating a round deactivates the previous round (if any) and activates the requested round in one transaction; the database's partial unique index guarantees at most one active round. Deactivating leaves no active round. Repeating an already-current activation state returns the round without changing its version.

`updateRound` checks version. Admins can change name or order, including for scored rounds. Changing criteria requires the round to be inactive with no evaluations. Removal likewise requires it to be inactive and unscored; criteria are deleted before the round in the same transaction. Removing or creating a configured round changes the denominator of the leaderboard normalization. Organizer round catalog and criterion maxima are still needed; round configuration is admin-entered.

## Attendance (D12)

[attendance.ts](../src/server/services/attendance.ts) projects a day's current roster as UNMARKED until attendance begins. The first valid PUT locks the team and snapshots **every member of that day's roster**, with the member name at that time. It then applies the specified PRESENT/ABSENT marks. Unmarked entries remain null in PostgreSQL and UNMARKED in DTOs. Later marking modifies that day's existing snapshot, which is independent of roster changes.

- The payload must contain 1–8 distinct IDs in the selected day's roster/snapshot. Invalid marks roll back the whole change.
- Scope is day + team. Each day has an independent lock flag; the team version is shared.
- Administrators can update present/absent after marking. API input cannot reset a mark to UNMARKED or change membership in an existing snapshot.
- All nonarchived teams appear, regardless of approval; archived teams are listed for days with retained snapshots. Archived teams cannot receive new marks because `lockTeam` rejects them.
- Admin roster/name corrections can affect live rosters without rewriting snapshots. A dedicated historical snapshot correction workflow is still pending.
- `attendanceCsv` in [csv.ts](../src/server/services/csv.ts) escapes quotes, commas and line breaks, prefixes formula-like cell values, and writes day, club, member ID, name and status.

## Round completion validation

Before explicit deactivation or switching from an active round, the service obtains the existing exclusive event lock and counts approved, nonarchived teams. Each requires an assigned judge's evaluation containing every criterion for the closing round. Unassigned teams, missing evaluations and incomplete criterion rows appear as distinct reasons. Approval, archive, assignment, score writes and round transitions participate in the event lock protocol so the closure check cannot silently race a scoring or eligibility change. The completion report is a current-state view; historical reports can change as eligibility changes.

An incomplete round returns HTTP 409 `ROUND_INCOMPLETE`. An administrator may deliberately close or switch by supplying a nonblank `incompleteReason` up to 500 characters, for example when suspending judging during an incident. The actual missing count and reason are stored on the closed round, and the audit trigger retains the previous and resulting values. Reactivation clears the current closure metadata while preserving audit history. A complete round can close without an override. This provisional policy and the treatment of unassigned approved clubs require organizer review before production.

## Delegated staff

The ADMIN staff API provisions or updates granular `PAYMENTS`, `ATTENDANCE` and `JUDGING` grants. Payment and attendance staff can operate across eligible resources of their own domain; they cannot mutate team approvals or roster membership. Staff with `JUDGING` appear in the existing judge assignment interface. Their scoring obeys the same active-round, team assignment, rubric and version rules as legacy judges. If judging permission is removed, retained assignments and evaluations are preserved and no new scores may be submitted by that account. A versioned staff update can restore access. Each permission or activation change is auditable.

## Judge management and assignments (D07, D13, D16)

[judges.ts](../src/server/services/judges.ts) lists judge app accounts joined to managed provider identity name/email, provisions existing identities, revokes role activity and stores full team-to-judge mappings with an ETag comparison under the event lock. A judge may handle many teams; each team may have one judge across rounds.

`setAssignments` checks duplicate team IDs, locks event state, compares the complete supplied mapping with previous rows, and validates all changed mappings reference active JUDGE or STAFF with `JUDGING` permission and approved nonarchived teams. It checks removed or changed assignments for any existing evaluation before deleting/inserting rows. An existing scored team mapping cannot be changed, preserving its original scoring authority. Empty mapping removes all unscored assignments if valid. Existing unchanged assignments can remain after their terms of eligibility change; `judgeTeams` and submission still filter current eligibility.

Revocation sets isActive=false. It preserves assignments/evaluations and prevents further judging. Since scored mappings cannot change and there is no reactivation endpoint, revoking a judge with scored teams can leave those teams without a scoring judge for later rounds. Plan operational recovery with the organizers before using this flow. Automatic equal distribution is deferred; currently admins balance manually.

## Evaluation and scoring (D07, D08)

[evaluations.ts](../src/server/services/evaluations.ts) exposes `judgeEvaluations` for a caller's own history and `submitEvaluation` for scoring.

1. Require JUDGE and obtain the shared event lock, rechecking actor activity.
2. Verify requested round is currently active and the team has the matching assignment.
3. Take an exclusive lock on the team row and verify approved, nonarchived state.
4. Load round criteria and validate every criterion exactly once via [scoring.ts](../src/server/services/scoring.ts) `validateScores`. Score must be finite, nonnegative, at most two decimals and <= criterion maximum. Convert to integer hundredths. The score maximum is backed by a composite database foreign key and a check constraint.
5. Insert an evaluation when no previous exists and no version was supplied. If an evaluation exists, require exact version, increment and replace its criterion-score rows atomically.
6. Return evaluation with ID, new version, updated timestamp and decimal scores. Next committed leaderboard read uses that value.

Closed round submissions fail with ROUND_INACTIVE, including edits; an administrator would need to reactivate that round for an edit. The same evaluation row retains submission/update timestamps and latest scores. The audit trigger records prior and resulting criterion score values on each changed score row and groups them with the evaluation revision by transaction ID.

## In-app notifications

Database triggers create a private team notice when registration actually transitions to APPROVED or REJECTED, or payment evidence actually transitions to REJECTED. The notice is inserted in the same transaction as the status update, so rolled-back, stale-version or repeated same-status writes produce no extra notice. Generated text is generic and leaves review reasons in their existing protected views.

Admins can create ANNOUNCEMENT or DEADLINE notices with an explicit recipient audience (ALL, REP, JUDGE or ADMIN), title, message and optional publication time. The default publication time is now. Deadlines require an explicit deadline later than publication. There is no assumed tournament schedule. Scheduled notices become visible through the inbox query when their publication time arrives; no worker or external mail/SMS delivery is required for this in-app flow. The admin history includes scheduled notices and automated team notices.

Every active application actor has a private inbox. Pending/rejected reps can see applicable notices, and team notices are scoped to the current team representative, including after reassignment. Read receipts are per actor and notification, idempotent, and only a visible notification can be marked read. The current actor and team ownership are rechecked within the transaction in [notifications.ts](../src/server/services/notifications.ts). No notice is broadcast to public visitors.

## Centralized audit history

Migration 0007 installs transactional row audit triggers on application tables for team/member/roster, payments, attendance, rounds/criteria, judges/assignments, evaluation/criterion scores, event visibility, account changes and notifications. Each record captures the database resource and row identifier, INSERT/UPDATE/DELETE operation, prior and resulting field values, actor ID and role when an authenticated mutation supplied them, timestamp and transaction ID. Shared singleton/compound operations are identifiable by transaction ID, including account revocation and reassignment together or score revision and criterion score updates together. Direct maintenance and initial registration without an authenticated application actor are recorded without an actor ID. Existing historic rows are not retroactively fabricated into events.

The trigger allowlists business fields, excludes object storage keys and managed Auth data, and records logo/evidence presence instead. Read receipts and rate limits are outside this audit stream. The runtime can read history through authorized admin services but cannot directly insert, edit or delete audit entries. Failures roll back with the domain transaction. Audit records may include private member/review data, so [audit.ts](../src/server/services/audit.ts) requires a live ADMIN role; the production retention/access policy remains an owner decision.

## Leaderboard (D08–D11)

[leaderboard.ts](../src/server/services/leaderboard.ts) starts with default-private event settings. Only an admin can preview privately or update visibility. Public responses include name, authorized logo URL, rank and normalized score, plus whole-board visibility and update time. The SQL CTE gates eligible and score data behind visibility or a current active admin account, then aggregates totals, configured-round maxima and public-field/eligible evaluation timestamps using one committed snapshot. A dedicated team timestamp changes only for public team metadata, so roster, attendance and payment edits do not expose their timing. Unchanged snapshots reuse rankings after a fresh access check; concurrent misses share the computation where access contexts match.

Current provisional formula for a team with R configured rounds:

```text
round fraction = sum of submitted criterion scores / sum of criterion maxima
missing round fraction = 0
normalized score = (1000 / R) × sum of all configured round fractions
if R = 0, score = 0
```

An approved nonarchived team is included even with no evaluation. Equal weights apply across all configured rounds including inactive/unscored ones. There is no payment or attendance filter. Example with two rounds each max 10:

| Club | Round 1 | Round 2 | Score / 1000 | Rank |
| ---- | ------- | ------- | ------------ | ---- |
| A    | 9       | 8       | 850          | 1    |
| B    | 8       | 9       | 850          | 1    |
| C    | 8       | missing | 400          | 3    |

`rankTeams` uses exact rational BigInt comparison, descending order, shared competition ranking (1,1,3) and stable team-ID order for exact ties. It rounds to two decimal places only for display. More than one evaluation per team/round or invalid stored maxima causes an internal error, protecting against inconsistent persisted scoring data.

All writes are reflected on the next GET after commit. The [Leaderboard](../src/components/leaderboard.tsx) client uses **Neon Realtime** as the primary update mechanism when configured (`NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` set together): it subscribes to a single sealed aggregate change-signal query and issues a debounced, single-flight conditional GET (`If-None-Match` / `304`) whenever the signal changes or after reconnecting. When Realtime is unavailable, unconfigured (neither variable set), disconnected, or stalled, it automatically falls back to conditional HTTP polling while visible (about every 1.5s for an open board, with exponential backoff on transient errors, and every 10s while waiting for a private board). A 60s conditional safety-net check guards against silently stalled WebSocket connections, and hidden tabs pause polling until focus returns. Previously received standings remain visible with a stale-status message during temporary failures; explicit privacy or authorization errors remove them immediately. Hiding the board closes public access on the next refresh (pushed immediately when Realtime is live), and a private-state public screen opens automatically once published (or via Check availability). Latency and audience capacity require staging verification.

## Extending rules

Changes to these domains often affect both DB constraints and HTTP DTOs. For example, introducing multiple judges per team would change assignment/evaluation uniqueness, history preservation, normalized fraction aggregation, permissions, UI and tests. Resolve the relevant decision with the named owners before changing the policy. Follow [contributing](CONTRIBUTING.md) for implementation and verification.
