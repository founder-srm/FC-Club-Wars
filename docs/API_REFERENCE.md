# API reference

All application handlers are under [src/app/api](../src/app/api/). This catalog describes their exported methods and actual implementations. The [shared models](../src/contracts/models.ts), [validators](../src/contracts/validation.ts) and [HTTP types](../src/contracts/http.ts) are the executable contract. Business state transitions are covered in [Business logic](BUSINESS_LOGIC.md). For frontend callers use the typed [application SDK](FRONTEND_INTEGRATION.md#typed-application-sdk).

## Request and response conventions

- Use same-origin URLs and the Neon Auth session cookie for authenticated calls. Mutations require an exact Origin matching `APP_ORIGIN` (including the auth proxy).
- For JSON bodies send `Content-Type: application/json` (case-insensitive, optional parameters). Other media types return 415. Use `multipart/form-data` with a boundary for uploads. `readJson` bounds bodies to 1 MiB and uses strict schemas.
- Path parameters in braces are placeholders. Team, member, round, criterion and payment IDs are UUIDs. Judge, representative and user IDs are opaque provider strings, trimmed, 1–200 characters.
- Query parameters are strings. Endpoints with documented query fields reject unrecognized or repeated keys with 422. `day` is required wherever shown as `day=1|2`, and becomes numeric 1 or 2. `version` is a positive integer, supplied as decimal digits in query strings or a JSON number in request bodies. Approved-representative authorization precedes roster query validation.
- Successful JSON responses are HTTP 200 unless indicated and `{ "data": … }`. Responses use `Cache-Control: no-store`. A 204 response is empty. Images and CSV are raw bodies. The provider auth proxy uses SDK-specific formats.
- In the tables, **REP** means approved representative acting on their own team, **ADMIN** and **JUDGE** mean an active app account of that role. Roles are exclusive. **Actor** includes pending/rejected representatives. See [authentication](AUTHENTICATION.md).

Example authenticated `GET /api/me`:

```json
{
  "data": {
    "id": "example-provider-user",
    "name": "Club Representative",
    "role": "REP",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "approvalStatus": "APPROVED"
  }
}
```

## Shared DTOs

Return types are unwrapped `data`. Null fields are explicit; `?` denotes optional keys.

| DTO                | Shape                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Me`               | id, name, role (ADMIN/JUDGE/REP/STAFF), permissions?, teamId?, approvalStatus?                                                                |
| `TeamSummary`      | id, name, logoUrl (string/null), approvalStatus (PENDING/APPROVED/REJECTED), paymentStatus (NOT_SUBMITTED/PENDING/VERIFIED/REJECTED), version |
| `Member`           | id, name, version                                                                                                                             |
| `DayRoster`        | day (1/2), constant: Member[], variable: Member[], count, version, attendanceLocked: boolean                                                  |
| `TeamDetail`       | TeamSummary + rosters: DayRoster[], constantsLocked: boolean, paymentReason: string/null                                                      |
| `Payment`          | id, teamId, teamName, status (PENDING/VERIFIED/REJECTED), reason: string/null, version, createdAt, reviewedAt: string/null                    |
| `Criterion`        | id, name, maxScore: number                                                                                                                    |
| `Round`            | id, name, order: number, isActive: boolean, criteria: Criterion[], version                                                                    |
| `AttendanceTeam`   | teamId, teamName, day, version, members: array of {id, memberId, name, status (PRESENT/ABSENT/UNMARKED)}                                      |
| `Judge`            | id, name, email, isActive: boolean                                                                                                            |
| `JudgeAssignment`  | judgeId, teamId                                                                                                                               |
| `Evaluation`       | id, teamId, roundId, scores: array of {criterionId, score: number}, version, updatedAt                                                        |
| `LeaderboardEntry` | name, logoUrl: string/null, rank: number, score: number                                                                                       |

Dates above are UTC ISO timestamps. IDs and names are strings; versions/counts are positive integers except count may be zero. The models file is suitable for direct type imports into the frontend.

### Common input shapes

Names are trimmed 1–120 characters. Optional reasons are trimmed strings up to 500 characters. A `MemberInput` is exactly one of `{name: string}` or `{existingMemberId: UUID}`. Unknown body properties fail validation, including injected role or ownership fields. Input types can be derived with `z.input<typeof schema>` or `z.infer<typeof schema>`.

## Collection pagination

All regular team, payment, attendance, judge, round, evaluation, notification and audit list endpoints accept optional `limit` (1–200, default 100) and `offset` (nonnegative, default 0). Responses keep the existing array envelope. When another page exists, the server includes `X-Next-Offset`. Payment ties use descending ID as a secondary sort. The assignment mapping is intentionally an atomic complete snapshot (up to 5000 assignments) and includes its ETag. The combined judge dashboard reads a consistent active-round snapshot for the current judge, including their assigned teams and evaluations.

## Authentication and registration

| Method and path          | Access                       | Input                               | Success                      |
| ------------------------ | ---------------------------- | ----------------------------------- | ---------------------------- |
| GET /api/auth/{...path}  | Provider rules               | Provider path/query                 | Provider response            |
| POST /api/auth/{...path} | Provider rules               | Provider body                       | Provider response            |
| GET /api/me              | Actor                        | None                                | Me                           |
| POST /api/registration   | Public or signed-in identity | clubName, repName, email, password? | 201 {teamId, approvalStatus} |

The auth catch-all at `src/app/api/auth/[...path]/route.ts` forwards only the three allowlisted browser operations below to `getAuth().handler()` with a 64 KiB streamed body limit. Other paths return 404, unsupported methods return 405. Browser auth uses secure session cookies; the upstream `set-auth-jwt`, `set-auth-token` and `x-neon-ret-request-id` response headers are removed. New representative signup goes through `POST /api/registration`. Use the typed [auth domain](../src/lib/api/auth.ts) and [auth lifecycle](AUTHENTICATION.md) for provider response handling.

### Provider operations used by the application

The catch-all hosts these browser-facing SDK operations. [Live smoke](../scripts/smoke-neon.ts) exercises sign-in and sign-out using provider responses and retained Set-Cookie headers:

| Method and provider path     | Body/session                                       | Result                                                       |
| ---------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| POST /api/auth/sign-in/email | {email,password}                                   | HTTP 200 in live smoke, provider session response and cookie |
| POST /api/auth/sign-out      | {} with provider session cookie                    | HTTP 200 in live smoke, session revoked                      |
| GET /api/auth/get-session    | provider cookie, optional disableCookieCache query | Provider user/session object or null                         |

Actual provider response fields and verification requirements vary with Neon Auth configuration. The smoke script creates synthetic staff identities using the server-side SDK directly under its development-only operator guard. The frontend should use the SDK methods instead of creating session cookies itself. Use /api/registration for ordinary representative registration so the application team/account is also created. Server-side provider session lookup uses `disableCookieCache=true`.

Registration email is normalized lowercase with max length 254. Password is 8–128 characters if supplied and required for anonymous new registrations. Existing authenticated users must supply their matching email. A valid optional password field is ignored for a signed-in recovery. Replaying the same registration returns HTTP 201 with the existing team ID and approval status. Anonymous requests are limited to eight attempts per normalized email and, in production with a verified ingress IP, 30 per IP per ten-minute window. Local development without a trusted ingress falls back to the email quota. A missing or invalid production ingress IP returns 503. Signed-in recovery is independent of anonymous quotas.

Example POST /api/registration from a signed-in identity:

```json
{
  "clubName": "Example Club",
  "repName": "Example Representative",
  "email": "rep@example.invalid"
}
```

201:

```json
{
  "data": {
    "teamId": "00000000-0000-4000-8000-000000000001",
    "approvalStatus": "PENDING"
  }
}
```

## Account recovery and representative reassignment

| Method and path                                | Access | Request                                                     | Success                      |
| ---------------------------------------------- | ------ | ----------------------------------------------------------- | ---------------------------- |
| POST /api/account/password-recovery/request    | Public | `{email}` (normalized, max 254)                             | `{accepted:true}`            |
| POST /api/account/password-recovery/reset      | Public | `{token,newPassword}` (token length 1–2048, password 8–128) | `{reset:true}`               |
| GET /api/admin/teams/{teamId}/representative   | ADMIN  | UUID path                                                   | `{representativeId,version}` |
| PATCH /api/admin/teams/{teamId}/representative | ADMIN  | UUID path, `{representativeId,version}`                     | `{representativeId,version}` |

Recovery limits JSON to 64 KiB; clients cannot choose a redirect or call the raw provider recovery routes through the auth catch-all. The request endpoint gives the same success response for known/missing emails and provider errors; see [auth recovery](AUTHENTICATION.md#password-recovery-and-representative-reassignment) for throttling and reset error handling. A reset token is managed by Neon and cannot be retrieved from the Club Wars API. An attempted transfer to an unavailable identity or an already linked team returns 409 DUPLICATE_RESOURCE, stale version returns 409 VERSION_CONFLICT, and unknown identity/archived team returns 404 NOT_FOUND. The transfer is atomic and preserves team data.

## Representative team and roster

| Method and path                                 | Access      | Input                                               | Success                          |
| ----------------------------------------------- | ----------- | --------------------------------------------------- | -------------------------------- |
| GET /api/teams/me                               | REP         | None                                                | TeamDetail                       |
| PATCH /api/teams/me                             | REP         | {name, version}                                     | TeamSummary; existing name only  |
| GET /api/teams/me/roster                        | REP         | query day=1\|2                                      | DayRoster                        |
| PUT /api/teams/me/roster/constant               | REP         | {members: MemberInput[4], version}                  | TeamDetail                       |
| POST /api/teams/me/roster/variable              | REP         | {day, member: MemberInput, version}                 | 201 DayRoster                    |
| PATCH /api/teams/me/roster/variable/{memberId}  | REP         | query day=1\|2; {replacement: MemberInput, version} | DayRoster                        |
| DELETE /api/teams/me/roster/variable/{memberId} | REP         | query day=1\|2&version=N                            | DayRoster                        |
| POST /api/teams/me/logo                         | REP         | multipart file                                      | {logoUrl}                        |
| POST /api/teams/me/payment                      | REP         | multipart file                                      | 201 {paymentId,status:"PENDING"} |
| GET /api/teams/{teamId}/logo                    | Conditional | UUID path                                           | Raw image/webp                   |

For a logo, access is allowed to admins, the approved team owner, assigned judges for an approved team, or everyone if the team is approved and the board published. Missing, archived and unauthorized logos return 404.

PUT /api/teams/me/roster/constant (first submission):

```json
{
  "version": 1,
  "members": [
    { "name": "Alex" },
    { "name": "Casey" },
    { "name": "Jordan" },
    { "name": "Morgan" }
  ]
}
```

POST /api/teams/me/roster/variable:

```json
{ "day": 1, "member": { "name": "Taylor" }, "version": 2 }
```

201 example for a team with four constants:

```json
{
  "data": {
    "day": 1,
    "constant": [
      {
        "id": "00000000-0000-4000-8000-000000000011",
        "name": "Alex",
        "version": 1
      },
      {
        "id": "00000000-0000-4000-8000-000000000012",
        "name": "Casey",
        "version": 1
      },
      {
        "id": "00000000-0000-4000-8000-000000000013",
        "name": "Jordan",
        "version": 1
      },
      {
        "id": "00000000-0000-4000-8000-000000000014",
        "name": "Morgan",
        "version": 1
      }
    ],
    "variable": [
      {
        "id": "00000000-0000-4000-8000-000000000015",
        "name": "Taylor",
        "version": 1
      }
    ],
    "count": 5,
    "version": 3,
    "attendanceLocked": false
  }
}
```

To replace Taylor send PATCH /api/teams/me/roster/variable/00000000-0000-4000-8000-000000000015?day=1 with {"replacement":{"name":"Sam"},"version":3}. To remove a slot send DELETE with day and the latest team version. A response's `DayRoster.version` is the team version shared by both days. Each member's version applies to its own record only.

Admins and representatives can assign up to four variable members per day in addition to the same four fixed members. Each `DayRoster.count` is at most eight, with up to twelve distinct people across the event. Use `existingMemberId` to reuse a variable member on another day. Replacing or removing a variable affects only the selected day.

### Uploads

Send one multipart field named `file`. JPEG, PNG and WebP up to 4 MiB, single frame, <=20 million pixels, actual format verified. Animated images and mismatched or unsupported formats return 415. Extra multipart fields, missing files or multiple files return 422. The request limit is 4 MiB + 64 KiB multipart overhead; normalized output must also fit 4 MiB. Current approval and payment eligibility are checked before reading the image. Approved upload attempts are capped at 20 per representative per ten-minute window.

```ts
import { clubWarsApi } from "@/lib/api";

async function sendLogo(file: File) {
  return clubWarsApi.team.uploadLogo(file);
}
```

200 example:

```json
{
  "data": {
    "logoUrl": "/api/teams/00000000-0000-4000-8000-000000000001/logo?v=0123456789abcdef01234567"
  }
}
```

Payment upload returns `{"data":{"paymentId":"00000000-0000-4000-8000-000000000031","status":"PENDING"}}` with 201. The binary image endpoints set image/webp, Content-Length, Content-Disposition inline, no-store and nosniff. Use an image element or raw fetch for binary files.

## Admin team management and payments

| Method and path                                             | Access                       | Input                                                               | Success                   |
| ----------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------- | ------------------------- |
| GET /api/admin/teams                                        | ADMIN                        | optional query approvalStatus=PENDING\|APPROVED\|REJECTED           | TeamSummary[]             |
| POST /api/admin/teams                                       | ADMIN                        | {name, representativeId}                                            | 201 TeamSummary (pending) |
| GET /api/admin/teams/{teamId}                               | ADMIN                        | UUID path                                                           | TeamDetail                |
| PATCH /api/admin/teams/{teamId}                             | ADMIN                        | {name, version}                                                     | TeamSummary               |
| DELETE /api/admin/teams/{teamId}                            | ADMIN                        | UUID path; query version (current team version)                     | 204 archive               |
| PATCH /api/admin/teams/{teamId}/approval                    | ADMIN                        | {status:"APPROVED"\|"REJECTED", reason?, version}                   | TeamSummary               |
| PUT /api/admin/teams/{teamId}/roster/constant               | ADMIN                        | {members: MemberInput[4], version}                                  | TeamDetail                |
| POST /api/admin/teams/{teamId}/roster/variable              | ADMIN                        | {day, member: MemberInput, version}                                 | 201 DayRoster             |
| PATCH /api/admin/teams/{teamId}/roster/variable/{memberId}  | ADMIN                        | query day; {replacement: MemberInput, version}                      | DayRoster                 |
| DELETE /api/admin/teams/{teamId}/roster/variable/{memberId} | ADMIN                        | query day&version                                                   | DayRoster                 |
| PATCH /api/admin/teams/{teamId}/members/{memberId}          | ADMIN                        | {name, version} (member version)                                    | Member                    |
| GET /api/admin/payments                                     | ADMIN or STAFF with PAYMENTS | optional query status=PENDING\|VERIFIED\|REJECTED                   | Payment[]                 |
| PATCH /api/admin/payments/{paymentId}                       | ADMIN or STAFF with PAYMENTS | {status:"VERIFIED"\|"REJECTED", reason?, version} (payment version) | Payment                   |
| GET /api/admin/payments/{paymentId}/evidence                | ADMIN or STAFF with PAYMENTS | UUID path                                                           | Raw image/webp            |

Example approval PATCH with the latest TeamSummary version:

```json
{ "status": "APPROVED", "reason": "Registration checked", "version": 1 }
```

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000001",
    "name": "Example Club",
    "logoUrl": null,
    "approvalStatus": "APPROVED",
    "paymentStatus": "NOT_SUBMITTED",
    "version": 2
  }
}
```

The payment list excludes archived teams. Authorized admins can still read retained evidence by payment ID after a team is archived. Review mutations require a currently accessible, non-archived team.

Payment review example:

```json
{
  "status": "REJECTED",
  "reason": "Please provide a clearer screenshot",
  "version": 1
}
```

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000031",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "teamName": "Example Club",
    "status": "REJECTED",
    "reason": "Please provide a clearer screenshot",
    "version": 2,
    "createdAt": "2027-01-01T10:00:00.000Z",
    "reviewedAt": "2027-01-01T10:05:00.000Z"
  }
}
```

## Delegated staff permissions

| Method and path                  | Access | Input                              | Success     |
| -------------------------------- | ------ | ---------------------------------- | ----------- |
| GET /api/admin/staff             | ADMIN  | Optional `limit`, `offset`         | `Staff[]`   |
| POST /api/admin/staff            | ADMIN  | `{userId, permissions}`            | 201 `Staff` |
| PATCH /api/admin/staff/{staffId} | ADMIN  | `{permissions, isActive, version}` | `Staff`     |

`Staff` contains `id`, `name`, `email`, `permissions`, `isActive`, `version`. Permission names are `PAYMENTS`, `ATTENDANCE`, `JUDGING`; arrays may be empty and must contain distinct values. The user ID must identify an existing Neon Auth identity without an application account for provisioning. Updates are limited to existing STAFF accounts and require the current version. Invalid input returns 422, unavailable identity 404, duplicate access or stale version 409, and non-admin access 403. `/api/me` returns the `permissions` array for STAFF. See [authentication](AUTHENTICATION.md#delegated-staff-permissions) for precise permission boundaries.

```json
{ "userId": "existing-provider-id", "permissions": ["PAYMENTS", "ATTENDANCE"] }
```

The existing payment list, evidence and review endpoints admit ADMIN or STAFF with `PAYMENTS`. The existing attendance list, mark and export endpoints admit ADMIN or STAFF with `ATTENDANCE`. Judge dashboard, team list, evaluations and submission admit legacy JUDGE or STAFF with `JUDGING`, and still require assignment for submission. Active-round reads admit ADMIN and actors with judging permission. Administrative team, assignment, round, publication and audit endpoints retain ADMIN-only access.

## Rounds

| Method and path                             | Access                      | Input                                                               | Success         |
| ------------------------------------------- | --------------------------- | ------------------------------------------------------------------- | --------------- |
| GET /api/rounds/active                      | ADMIN or judging permission | None                                                                | Round or null   |
| GET /api/admin/rounds/{roundId}/completion  | ADMIN                       | UUID; optional limit, offset                                        | RoundCompletion |
| GET /api/admin/rounds                       | ADMIN                       | None                                                                | Round[]         |
| POST /api/admin/rounds                      | ADMIN                       | {name, order, criteria:[{name,maxScore}]}                           | 201 Round       |
| PATCH /api/admin/rounds/{roundId}           | ADMIN                       | {name?,order?,criteria?,version} at least one mutable field         | Round           |
| DELETE /api/admin/rounds/{roundId}          | ADMIN                       | UUID path                                                           | 204             |
| POST /api/admin/rounds/{roundId}/activate   | ADMIN                       | {version, expectedActive: {id, version} or null, incompleteReason?} | Round           |
| POST /api/admin/rounds/{roundId}/deactivate | ADMIN                       | {version, expectedActive: {id, version} or null, incompleteReason?} | Round           |

Order is integer 1–10,000. Criteria arrays contain 1–100 items with unique names (case-insensitive), maxima >0 and <=1,000,000, at most two decimal places. Creating a round leaves it inactive.

POST /api/admin/rounds:

```json
{
  "name": "Example Round",
  "order": 1,
  "criteria": [{ "name": "Presentation", "maxScore": 10 }]
}
```

201:

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000021",
    "name": "Example Round",
    "order": 1,
    "isActive": false,
    "criteria": [
      {
        "id": "00000000-0000-4000-8000-000000000022",
        "name": "Presentation",
        "maxScore": 10
      }
    ],
    "version": 1
  }
}
```

Activate via its /activate endpoint using the target round version and the currently displayed active round ID/version (null when no round is active). Example input when no round is active: `{"version":1,"expectedActive":null}`; next GET /api/rounds/active returns the same round with active true and incremented version. When no round is active the result is `{"data":null}`.

`RoundCompletion` contains `roundId`, `requiredCount`, `completedCount`, `missingCount`, `missing` (paged objects with `teamId`, `teamName`, nullable `judgeId`, `reason`) and nullable `nextOffset`. Reasons are `UNASSIGNED`, `MISSING_EVALUATION` and `INCOMPLETE_EVALUATION`. Counts always describe the entire eligible set. Example response for a missing assignment:

```json
{
  "data": {
    "roundId": "00000000-0000-4000-8000-000000000021",
    "requiredCount": 1,
    "completedCount": 0,
    "missingCount": 1,
    "missing": [
      {
        "teamId": "00000000-0000-4000-8000-000000000001",
        "teamName": "Example Club",
        "judgeId": null,
        "reason": "UNASSIGNED"
      }
    ],
    "nextOffset": null
  }
}
```

Deactivating an incomplete round or activating a different round while the current round is incomplete returns 409 `ROUND_INCOMPLETE`. After reviewing the report an administrator can submit `incompleteReason` (1–500 trimmed characters) in the activation/deactivation input. The closed round reports `incompleteCloseReason` and `incompleteCloseMissingCount` until reactivation; audit history retains the decision. Stale versions remain 409 `VERSION_CONFLICT`.

## Attendance

| Method and path                  | Access                         | Input                                                              | Success          |
| -------------------------------- | ------------------------------ | ------------------------------------------------------------------ | ---------------- |
| GET /api/admin/attendance        | ADMIN or STAFF with ATTENDANCE | query day=1\|2, optional teamId                                    | AttendanceTeam[] |
| PUT /api/admin/attendance        | ADMIN or STAFF with ATTENDANCE | {day,teamId,version,marks:[{memberId,status:"PRESENT"\|"ABSENT"}]} | AttendanceTeam   |
| GET /api/admin/attendance/export | ADMIN or STAFF with ATTENDANCE | query day=1\|2, optional teamId                                    | CSV attachment   |

marks length 1–8, distinct snapshot member IDs. First write snapshots all current roster members, including unmarked ones. Use the team version from the attendance response.

Day-specific lists and exports include archived teams with an existing snapshot for that day. Those records remain readable through administrative endpoints, and marking an archived team is forbidden.

```json
{
  "day": 1,
  "teamId": "00000000-0000-4000-8000-000000000001",
  "version": 3,
  "marks": [
    { "memberId": "00000000-0000-4000-8000-000000000011", "status": "PRESENT" }
  ]
}
```

Example response fragment (other snapshot members omitted for readability):

```json
{
  "data": {
    "day": 1,
    "teamId": "00000000-0000-4000-8000-000000000001",
    "teamName": "Example Club",
    "version": 4,
    "members": [
      {
        "id": "00000000-0000-4000-8000-000000000011",
        "memberId": "00000000-0000-4000-8000-000000000011",
        "name": "Alex",
        "status": "PRESENT"
      }
    ]
  }
}
```

GET /api/admin/attendance/export?day=1 returns text/csv; charset=utf-8, filename attendance-day-1.csv, no-store and nosniff. Columns are quoted, joined with CRLF, and formula-like cell values escaped:

```csv
"Day","Club","Member ID","Member name","Status"
"1","Example Club","00000000-0000-4000-8000-000000000011","Alex","PRESENT"
```

## Judges and evaluations

| Method and path                               | Access                                                  | Input                                                                      | Success                                                                           |
| --------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| GET /api/admin/judges                         | ADMIN                                                   | None                                                                       | Judge[] (includes inactive)                                                       |
| POST /api/admin/judges                        | ADMIN                                                   | {userId} provider ID                                                       | 201 Judge                                                                         |
| DELETE /api/admin/judges/{judgeId}            | ADMIN                                                   | provider ID path                                                           | 204 revoke                                                                        |
| GET /api/admin/judge-assignments              | ADMIN                                                   | None                                                                       | JudgeAssignment[]                                                                 |
| PUT /api/admin/judge-assignments              | ADMIN                                                   | {assignments: JudgeAssignment[]} full mapping and If-Match header from GET | JudgeAssignment[]                                                                 |
| GET /api/judge/teams                          | JUDGE or STAFF with JUDGING                             | None                                                                       | array of {id,name,logoUrl}                                                        |
| GET /api/judge/dashboard                      | JUDGE or STAFF with JUDGING                             | None                                                                       | {round: Round/null, teams: array of {id,name,logoUrl}, evaluations: Evaluation[]} |
| GET /api/judge/evaluations                    | JUDGE or STAFF with JUDGING                             | required query roundId                                                     | Evaluation[] for caller and round                                                 |
| PUT /api/judge/evaluations/{teamId}/{roundId} | JUDGE or STAFF with JUDGING + assignment + active round | EvaluationInput {scores:[{criterionId,score}],version?}                    | Evaluation                                                                        |

PUT assignments replaces the full mapping (0–5000 items). Read the ETag on GET and supply it as If-Match on PUT. Stale or missing preconditions return VERSION_CONFLICT. Each team can occur once. Preserve other teams' mappings when editing one assignment; scored mappings cannot change. Example:

```json
{
  "assignments": [
    {
      "judgeId": "example-judge-user",
      "teamId": "00000000-0000-4000-8000-000000000001"
    }
  ]
}
```

```json
{
  "data": [
    {
      "judgeId": "example-judge-user",
      "teamId": "00000000-0000-4000-8000-000000000001"
    }
  ]
}
```

PUT evaluation for the assigned team and active round with all criteria (1–100 entries, finite values 0–1,000,000, up to two decimals and within each criterion max). Creation omits version:

```json
{
  "scores": [
    { "criterionId": "00000000-0000-4000-8000-000000000022", "score": 8.5 }
  ]
}
```

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000041",
    "teamId": "00000000-0000-4000-8000-000000000001",
    "roundId": "00000000-0000-4000-8000-000000000021",
    "scores": [
      { "criterionId": "00000000-0000-4000-8000-000000000022", "score": 8.5 }
    ],
    "version": 1,
    "updatedAt": "2027-01-01T12:00:00.000Z"
  }
}
```

To edit, supply all criterion scores again plus `"version":1`. The same evaluation ID is returned with incremented version. GET evaluations can retrieve prior-round caller history; the PUT is restricted to the active round.

## Leaderboard and visibility

| Method and path                       | Access                                      | Input            | Success                                                           |
| ------------------------------------- | ------------------------------------------- | ---------------- | ----------------------------------------------------------------- |
| GET /api/leaderboard                  | Public when published; otherwise ADMIN only | None                      | {public:boolean,entries:LeaderboardEntry[],updatedAt:string/null} |
| POST /api/leaderboard/live            | Public for `public`; ADMIN for `admin`      | {scope:"public"\|"admin"} | {enabled:false} or {enabled:true,url,sealed}                      |
| GET /api/admin/settings/leaderboard   | ADMIN                                       | None                      | {public:boolean}                                                  |
| PATCH /api/admin/settings/leaderboard | ADMIN                                       | {public:boolean}          | {public:boolean}                                                  |

`POST /api/leaderboard/live` seals a short-lived single-row Neon Realtime change-signal query for the requested scope and enforces the standard `Origin` check and `no-store`. When neither `NEON_REALTIME_URL` nor `NEON_REALTIME_SECRET` is configured, it returns `{"data":{"enabled":false}}` so clients fall back to conditional HTTP polling. Setting only one of the two variables fails configuration validation with HTTP 500. When enabled, `data` contains `{ enabled: true, url, sealed: { capability, expiresAt, queryFingerprint } }`; the signing secret is never returned. `scope: "public"` requires no session and gates team, round and evaluation aggregates behind `leaderboard_public = true` so hidden boards leak no private timing or counts. `scope: "admin"` requires an active `ADMIN` session (otherwise 401/403).

PATCH body `{"public":true}` returns `{"data":{"public":true}}`. Assuming a single configured round and the above 8.5/10 evaluation, the public GET example is:

```json
{
  "data": {
    "public": true,
    "entries": [
      { "name": "Example Club", "logoUrl": null, "rank": 1, "score": 850 }
    ],
    "updatedAt": "2027-01-01T12:00:00.000Z"
  }
}
```

An admin can read the same shape with public false for preview. Successful reads include an ETag. Supplying a matching If-None-Match returns HTTP 304 with an empty body only after the current visibility and access check passes. Responses remain no-store. A newly uploaded logo changes its opaque revision query parameter without exposing the object key. Private board requests from other actors or guests receive 403 LEADERBOARD_PRIVATE. `updatedAt` summarizes visibility, round, eligible team public-field and eligible evaluation timestamps. Private roster/payment/attendance updates and excluded teams do not change it. Use the ETag to detect changes to the board, including removal of a previously eligible team.

## Notifications

| Method and path                              | Access                                 | Request                   | Success                 |
| -------------------------------------------- | -------------------------------------- | ------------------------- | ----------------------- |
| GET /api/notifications                       | Actor (including pending/rejected REP) | optional limit, offset    | `Notification[]`        |
| PUT /api/notifications/{notificationId}/read | Actor                                  | UUID path; empty body     | `{id,readAt}`           |
| GET /api/admin/notifications                 | ADMIN                                  | optional limit, offset    | `AdminNotification[]`   |
| POST /api/admin/notifications                | ADMIN                                  | `NotificationCreateInput` | 201 `AdminNotification` |

Notification has `id`, `kind` (`APPROVAL`, `PAYMENT_REJECTION`, `ANNOUNCEMENT`, `DEADLINE`), `title`, `message`, `publishAt`, nullable `deadlineAt` and nullable `readAt`. AdminNotification includes audience (`ALL`, `REP`, `JUDGE`, `ADMIN`, `STAFF`), nullable `teamId`, nullable `createdBy`, and `createdAt` in place of the actor read receipt. Event timestamps are ISO datetime strings. Inbox lists are ordered by publication time then ID descending. Only published role/team-scoped notices can be marked; a hidden or nonexistent notice returns 404. Read receipts are idempotent and preserve the first read time. Admin history includes scheduled notices.

Example manual deadline POST (only ANNOUNCEMENT and DEADLINE can be created manually):

```json
{
  "kind": "DEADLINE",
  "audience": "REP",
  "title": "Roster deadline",
  "message": "Confirm your day roster before the stated deadline.",
  "publishAt": "2027-01-01T08:00:00.000Z",
  "deadlineAt": "2027-01-02T08:00:00.000Z"
}
```

`title` is 1–120 characters, `message` 1–2000, trimmed; `publishAt` defaults to now. Deadline is required only for DEADLINE and must be after publication. [Contracts](../src/contracts/notifications.ts) define the input and response schemas.

## Audit

| Method and path      | Access | Request                                                                                    | Success        |
| -------------------- | ------ | ------------------------------------------------------------------------------------------ | -------------- |
| GET /api/admin/audit | ADMIN  | optional `resource`, `resourceId`, `actorId`, `action`, `transactionId`, `limit`, `offset` | `AuditEvent[]` |

`resource` is the exact application table name defined in [audit.ts](../src/contracts/audit.ts). `action` is INSERT, UPDATE or DELETE; `transactionId` is a decimal string. Records include UUID `id`, nullable `actorId`/`actorRole`, `action`, `resource`, string `resourceId`, nullable JSON object `before` and `after`, `transactionId` and ISO `createdAt`. Results are paginated in descending timestamp/ID order. One transaction may produce multiple rows. No application endpoint mutates audit history. Unauthorized actors receive 403; invalid filters return 422.

## Error handling

[ApiError](../src/server/http/errors.ts) carries status, code, safe message and optional fieldErrors. The response always gets a new request ID, which helps correlate unexpected server failure logs. Validation fields use dot-separated paths, or _request for whole-body issues.

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "This record has changed. Reload and retry.",
    "requestId": "00000000-0000-4000-8000-000000000099"
  }
}
```

| HTTP | Code                             | Typical cause                                                                             |
| ---- | -------------------------------- | ----------------------------------------------------------------------------------------- |
| 400  | VALIDATION_ERROR, UPLOAD_INVALID | Malformed JSON or multipart                                                               |
| 401  | UNAUTHENTICATED                  | Absent or expired session                                                                 |
| 403  | FORBIDDEN                        | Wrong role, no app access, origin mismatch, changed actor or different registration email |
| 403  | APPROVAL_REQUIRED                | Rep team is pending/rejected                                                              |
| 403  | ASSIGNMENT_REQUIRED              | Judge lacks matching eligible assignment                                                  |
| 403  | LEADERBOARD_PRIVATE              | Board hidden for caller                                                                   |
| 404  | NOT_FOUND                        | Missing/archived resource, inaccessible owner/member/logo                                 |
| 409  | ROSTER_LIMIT                     | Fifth variable on the selected day, duplicate day member or fixed member overlap |
| 409  | CONSTANT_LOCKED                  | Rep constant roster is locked                                                             |
| 409  | ROUND_INACTIVE, ROUND_INCOMPLETE | Scoring target is inactive, or closing round has missing evaluations                      |
| 409  | VERSION_CONFLICT                 | Stale/missing/conflicting version                                                         |
| 409  | DUPLICATE_RESOURCE               | Unique resource collision or conflicting registration/provisioning                        |
| 409  | HISTORY_CONFLICT                 | Frozen attendance, already reviewed payment, protected round/assignment                   |
| 413  | VALIDATION_ERROR, UPLOAD_INVALID | Payload too large                                                                         |
| 415  | VALIDATION_ERROR, UPLOAD_INVALID | Unsupported JSON media type, multipart or image type                                      |
| 422  | VALIDATION_ERROR, UPLOAD_INVALID | Invalid fields or score/membership/criterion rules, invalid image                         |
| 429  | RATE_LIMITED                     | Registration limit exceeded                                                               |
| 500  | INTERNAL_ERROR                   | Unexpected provider, database, storage or application failure                             |
| 503  | INTERNAL_ERROR                   | Registration provider temporarily unavailable                                             |

The browser [SDK transport](../src/lib/api-client.ts) additionally emits NETWORK_ERROR and REQUEST_TIMEOUT (status 0), REQUEST_FAILED for unrecognized HTTP failures, and INVALID_RESPONSE (502) for malformed successful responses. For a 409 reload the authoritative resource before asking the user to retry. Do not auto-merge stale scores or rosters. For frontend examples and state handling see [Frontend integration](FRONTEND_INTEGRATION.md).
