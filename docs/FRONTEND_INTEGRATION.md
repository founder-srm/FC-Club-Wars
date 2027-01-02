# Frontend integration

The current App Router UI is a functional integration baseline. Dashboard owners can replace or extend components while preserving authenticated server flows and shared backend contracts. [API reference](API_REFERENCE.md) is the endpoint catalog; [business logic](BUSINESS_LOGIC.md) explains the transitions, locks and eligibility constraints.

## Screen and API map

| Page                                       | Main implementation                                                                                                                    | Data/operations                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| /                                          | [app/page.tsx](../src/app/page.tsx)                                                                                                    | Basic public home links                                                   |
| /register, /login                          | [register](../src/app/register/page.tsx), [login](../src/app/login/page.tsx)                                                           | POST registration and Neon email auth                                     |
| /forgot-password, /reset-password          | [password-recovery.tsx](../src/components/password-recovery.tsx)                                                                       | Provider-backed reset request and completion                              |
| /notifications                             | [notification-inbox.tsx](../src/components/notification-inbox.tsx)                                                                     | Published notices and per-account read receipts                           |
| /admin/notifications                       | [admin/notifications.tsx](../src/components/admin/notifications.tsx)                                                                   | Create and schedule notices, review publication history                   |
| /admin/audit                               | [admin/audit.tsx](../src/components/admin/audit.tsx)                                                                                   | Filter and inspect audit history                                          |
| /dashboard, /pending, /access-denied       | [dashboard](../src/app/dashboard/page.tsx), [pending](../src/app/pending/page.tsx), [access denied](../src/app/access-denied/page.tsx) | Server access routing and status                                          |
| /team, /team/settings                      | [team-summary.tsx](../src/components/team-summary.tsx)                                                                                 | Team details, logo/payment upload                                         |
| /team/roster                               | [team-roster.tsx](../src/components/team-roster.tsx)                                                                                   | Constant and variable rosters                                             |
| /admin, /admin/teams                       | [admin index](../src/app/admin/page.tsx), [admin teams](../src/app/admin/teams/page.tsx)                                               | Team list, creation, pending payment review                               |
| /admin/teams/{id}                          | [admin-team.tsx](../src/components/admin-team.tsx) and shared TeamRoster                                                               | Review, edit, archive, roster/member corrections, representative transfer |
| /admin/staff                               | [staff/page.tsx](../src/app/admin/staff/page.tsx)                                                                                      | Provision, edit and revoke delegated permissions                          |
| /staff, /staff/payments, /staff/attendance | [staff](../src/app/staff/)                                                                                                             | Permission-scoped operational screens                                     |
| /admin/rounds                              | [rounds/page.tsx](../src/app/admin/rounds/page.tsx)                                                                                    | Create/edit/remove rounds, completion validation and activate/deactivate  |
| /admin/attendance                          | [attendance/page.tsx](../src/app/admin/attendance/page.tsx)                                                                            | Day roster, marks, CSV                                                    |
| /admin/judges                              | [judges/page.tsx](../src/app/admin/judges/page.tsx)                                                                                    | Judge provisioning/revocation, full assignment mapping                    |
| /judge                                     | [judge-dashboard.tsx](../src/components/judge-dashboard.tsx)                                                                           | Active round and assigned teams                                           |
| /judge/teams/{id}                          | [score-editor.tsx](../src/components/score-editor.tsx)                                                                                 | Current criteria, saved scores, submit/edit                               |
| /leaderboard, /admin/leaderboard           | [leaderboard.tsx](../src/components/leaderboard.tsx)                                                                                   | Public/private board and admin toggle                                     |

The protected admin, team, judge and pending layouts call `requireDashboardPage`, so nested routes receive consistent authorization. Use server layouts for coarse access and let resource APIs enforce domain rules. The current styling lives in [globals.css](../src/app/globals.css), with reusable responsive table, button and feedback classes.

## Typed application SDK

Import `clubWarsApi` from [src/lib/api/index.ts](../src/lib/api/index.ts) in client components. The SDK is the application-facing interface for every implemented route. Domain modules own HTTP methods, paths, URL encoding, request payloads, response schemas and special headers. Dashboard code calls these operations without constructing API URLs or selecting response types manually.

The SDK uses the shared [response DTOs](../src/contracts/models.ts), [request types inferred from Zod](../src/contracts/requests.ts) and [response schemas](../src/contracts/read-contracts.ts). Import payload types from the SDK entry point or the contracts; use type-only imports for DTOs. Requests are type-checked at compile time and the server remains responsible for runtime input validation, authorization and business rules. The SDK validates successful read and mutation responses and projects the declared DTO shape. Use the same-origin app in the browser; Server Components should continue to call guarded services directly and pass serializable initial DTOs to client components.

### Domain operations

| Domain                        | Typed operations                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account                       | `me`, `register`, `auth.signIn`, `auth.signOut`, `auth.session`                                                                                                      |
| Account recovery              | `recovery.requestPasswordReset`, `recovery.resetPassword`, `recovery.representative`, `recovery.reassignRepresentative`                                              |
| Notifications                 | `notifications.list`, `notifications.markRead`, `admin.notifications.list`, `admin.notifications.create`                                                             |
| Audit                         | `audit.list`                                                                                                                                                         |
| Representative                | `team.detail`, `team.update`, `team.roster.day`, `team.roster.setConstants`, `team.roster.addVariable`, `team.roster.replaceVariable`, `team.roster.removeVariable`  |
| Files                         | `team.uploadLogo`, `team.uploadPayment`, `team.logo`, `admin.payments.evidence`, `admin.attendance.exportCsv`                                                        |
| Admin teams                   | `admin.teams.list`, `detail`, `create`, `update`, `reviewApproval`, `archive`, `updateMember`; `admin.teams.roster(teamId)` exposes the four roster write operations |
| Admin payments                | `admin.payments.list`, `review`, `evidence`                                                                                                                          |
| Admin staff                   | `admin.staff.list`, `provision`, `update`                                                                                                                            |
| Admin rounds                  | `admin.rounds.list`, `create`, `update`, `remove`, `activate`, `deactivate`, `completion`                                                                            |
| Admin attendance              | `admin.attendance.list`, `mark`, `exportCsv`                                                                                                                         |
| Admin judges                  | `admin.judges.list`, `provision`, `revoke`; `admin.assignments.list`, `replace`                                                                                      |
| Judge                         | `judge.dashboard`, `teams`, `evaluations`, `submit`                                                                                                                  |
| Shared rounds and leaderboard | `rounds.active`, `leaderboard.standings`, `leaderboard.ifChanged`, `leaderboard.live`, `admin.leaderboard.visibility`, `admin.leaderboard.setVisibility` |

Use the IDE's TypeScript completion to inspect arguments and return values. The [API reference](API_REFERENCE.md) lists the actual HTTP contracts behind these methods. The Neon Auth operations delegate to the existing typed provider client; use `me` to read Club Wars access and approval rather than interpreting a provider session's role.

### Staff and round completion

The `/staff` dashboard shows permitted links for payment review, attendance and judging. The `/admin/staff` page uses `clubWarsApi.admin.staff.list`, `.provision` and `.update`, with versioned edits and `permissions` as typed enum arrays. Use `me().get()` to derive current STAFF grants. Payment/attendance staff consume the existing typed domain operations and never need the administrator team-management SDK. The judge screen remains available for STAFF with JUDGING.

```ts
const configuredStaff = await clubWarsApi.admin.staff.list().get();
const first = configuredStaff[0];
if (first)
  await clubWarsApi.admin.staff.update(first.id, {
    permissions: ["PAYMENTS", "ATTENDANCE"],
    isActive: true,
    version: first.version,
  });
const report = await clubWarsApi.admin.rounds
  .completion(roundId, { limit: 50 })
  .get();
```

Show the report's completed and missing counts, missing team names/reasons and `nextOffset`. Refresh it before closure or when a `ROUND_INCOMPLETE` response arrives. An explicit incomplete closure requires the operator to enter a reason and confirm; submit `incompleteReason` with the existing version/expectedActive payload. Refresh both round and completion queries after the mutation. Errors and stale versions use the shared SDK error envelope.

### Direct reads and writes

A read method returns a typed `ApiQuery<T>` descriptor with three members. Its `key` identifies the request, including normalized query parameters. `get(options?)` resolves to the data DTO, while `fetch(options?)` resolves to `{data, etag, nextOffset}`. The descriptor does not send a request until consumed. Mutations return the stored DTO directly, except assignment replacement, which returns full metadata so its new ETag is available. Deletes that return HTTP 204 resolve to `undefined`.

```ts
import { clubWarsApi } from "@/lib/api";

export async function addDayOneMember(name: string) {
  const team = await clubWarsApi.team.detail().get();
  const roster = await clubWarsApi.team.roster.addVariable({
    day: 1,
    member: { name },
    version: team.version,
  });
  return roster; // inferred DayRoster
}
```

Application data and file operations accept an optional `{ signal }` to cancel an in-flight request; auth methods accept the Neon SDK's native arguments. The underlying [transport](../src/lib/api-client.ts) uses same-origin credentials, no-store, a 15-second per-request timeout and a 30-second overall paginated-read budget. It unwraps the API success envelope and throws `ClientApiError` with status, code, safe message, optional fieldErrors and requestId. An aborted request stays abortable. A network failure or timeout has status 0; an unexpected success shape is INVALID_RESPONSE (502). The low-level generic `api<T>` and `apiResult<T>` remain for legacy callers; new UI work should use the SDK.

### Recovery, notifications and audit

```ts
const rep = await clubWarsApi.recovery.representative(teamId).get();
await clubWarsApi.recovery.reassignRepresentative(teamId, {
  representativeId: replacementProviderUserId,
  version: rep.version,
});
const inbox = await clubWarsApi.notifications
  .list({ limit: 50, offset: 0 })
  .fetch();
if (inbox.data[0]) await clubWarsApi.notifications.markRead(inbox.data[0].id);
const history = await clubWarsApi.audit
  .list({ resource: "criterion_scores", limit: 50 })
  .fetch();
```

Refresh both team and representative state after a transfer or version conflict. Use `useApi` for inbox and audit pagination, and refresh the inbox after marking a notice read. Admins can schedule an announcement or deadline with `admin.notifications.create`; deadlines require `deadlineAt`, and all supplied timestamps include a timezone. Notices are in-app and become visible on the next eligible read after publication. Keep reset tokens in memory only, submit through `recovery.resetPassword`, and offer a generic confirmation for reset requests. See [authentication](AUTHENTICATION.md#password-recovery-and-representative-reassignment).

### Pagination and ETags

Collection reads without a limit or offset follow all pages using X-Next-Offset; lists with explicit limit or offset return a single page. Use `fetch()` when you need continuation metadata.

```ts
const page = await clubWarsApi.admin.teams
  .list({
    approvalStatus: "PENDING",
    limit: 50,
    offset: 0,
  })
  .fetch();

if (page.nextOffset !== null) {
  const next = await clubWarsApi.admin.teams
    .list({
      approvalStatus: "PENDING",
      limit: 50,
      offset: page.nextOffset,
    })
    .fetch();
  // Render the requested page with next.data and next.nextOffset.
}

const mapping = await clubWarsApi.admin.assignments.list().fetch();
if (mapping.etag) {
  const saved = await clubWarsApi.admin.assignments.replace(
    { assignments: mapping.data },
    mapping.etag,
  );
  // Keep saved.etag for the next complete mapping replacement.
}

const current = await clubWarsApi.leaderboard.standings().fetch();
if (current.etag) {
  const subsequent = await clubWarsApi.leaderboard.ifChanged(current.etag);
  if (!subsequent.notModified) {
    // Render subsequent.data and store subsequent.etag.
  }
}
```

The assignment ETag is sent unchanged as If-Match; the complete desired mapping must include unaffected assignments. Conditional leaderboard reads send If-None-Match and return a discriminated `notModified` result for 304. Private boards still produce the server's 403 error. Only retain a previously received board after a successful 304 for the same representation, and discard it on a privacy/access error. Resource versions remain required where the shared request type requires them. Round activation/deactivation accepts the target version plus `expectedActive` identifying the currently displayed round/version or `null` when there is no active round.

### Multipart and binary data

Use the upload methods with a browser `File`. The SDK checks the shared size limit and supported MIME types, builds a single `file` form field and lets the browser create its multipart boundary. Server-side content validation remains authoritative. The returned URL already contains the opaque logo revision; use it directly in images.

```ts
const { logoUrl } = await clubWarsApi.team.uploadLogo(file);
const payment = await clubWarsApi.team.uploadPayment(screenshot);
```

File resources expose a typed URL for ordinary browser navigation/streaming, and an authorized `fetch()` that returns a streaming `Response` with the original file headers. It validates the expected media type and throws the same structured API errors on denial. Use a normal link or image for the default browser flow; consume `response.blob()` only when you actually need the file bytes.

```tsx
<a href={clubWarsApi.admin.attendance.exportCsv({ day: 1 }).url}>
  Download attendance
</a>
<a href={clubWarsApi.admin.payments.evidence(paymentId).url} target="_blank" rel="noopener noreferrer">
  View payment evidence
</a>
```

## Loading, errors and mutations

[api-state.tsx](../src/components/api-state.tsx) provides the shared UI primitives:

| Utility/component                                 | Behavior                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useApi(query or null, retainOnError?, initial?)` | Infers `data` from an SDK query. Fetches on stable query key or refresh revision changes, aborts stale requests and returns data, error, loading, refreshing, refresh, etag and nextOffset. `null` disables loading. Refresh resolves after the requested result has committed to React state. |
| `useMutation(onSuccess?)`                         | Exposes pending, error, saved and async run(task). A ref blocks duplicate submissions; onSuccess (normally a refresh) is awaited before unlocking. run resolves to boolean.                                                                                                                    |
| `FetchState`                                      | Loading status, error and Retry button. Pass the source and onRetry plus result content.                                                                                                                                                                                                       |
| `ErrorNotice`                                     | Alert message, human-readable field errors and a Sign in again link on 401.                                                                                                                                                                                                                    |
| `Feedback`                                        | ErrorNotice plus Saved status.                                                                                                                                                                                                                                                                 |

```tsx
"use client";
import {
  Feedback,
  FetchState,
  useApi,
  useMutation,
} from "@/components/api-state";
import { clubWarsApi } from "@/lib/api";

export function AddMemberForm() {
  const source = useApi(clubWarsApi.team.detail());
  const mutation = useMutation(source.refresh);

  return (
    <FetchState {...source} onRetry={source.refresh}>
      {source.data && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = String(new FormData(form).get("name") ?? "");
            const version = source.data!.version;
            if (
              await mutation.run(() =>
                clubWarsApi.team.roster.addVariable({
                  day: 1,
                  member: { name },
                  version,
                }),
              )
            )
              form.reset();
          }}
        >
          <label>
            Day 1 variable member <input name="name" required maxLength={120} />
          </label>
          <button disabled={mutation.pending || source.loading}>
            Add member
          </button>
          <Feedback {...mutation} />
          <button type="button" onClick={source.refresh}>
            Reload roster
          </button>
        </form>
      )}
    </FetchState>
  );
}
```

Query descriptors can be created inside render; the hook tracks their stable key, so unchanged parameters do not trigger another read. Changing filters or disabling a query aborts stale work. A server-prefetched initial result can be supplied as `{data, etag?, nextOffset?}` for the matching query. Pass the current authoritative resource version into mutations and refresh or apply their response on success. Team versions are shared across roster and attendance changes; member, round, payment and evaluation versions are independent. Handle VERSION_CONFLICT by refreshing the resource and letting the user reapply their intent. Render field errors on 422, explain blocked state on 409 and require reauthentication on 401.

### Authentication

The SDK's auth methods retain the provider's own result types and cookie protocol. Check the returned provider error before navigating. Read application access using `me().get()` or `useApi(clubWarsApi.me())`; use `pageActor()` on the server.

```ts
const result = await clubWarsApi.auth.signIn({ email, password });
if (result.error) throw new Error("Sign-in failed");
const actor = await clubWarsApi.me().get();
// actor.role and actor.approvalStatus are Club Wars application access.
```

`auth.session()` returns the Neon provider session, and `auth.signOut()` clears it through the provider SDK. Preserve the existing login redirects and hard document navigation after sign-out. The browser attaches secure cookies and Origin; no credential values are handled by application UI code.

## Initial data and dashboard reads

Protected page entry points call `requireDashboardPage` on each server-rendered navigation and seed their client hooks with initial service DTOs. The judge dashboard reads the active round, assigned teams and evaluations together via `judge.dashboard()`. Admin team and payment lists use explicit bounded pages. Other consumers that need complete event collections use the SDK's automatic paging. Pass only initial DTOs (and optional version/ETag metadata) across the Server Component boundary.

## Specific dashboard integrations

### Team roster and uploads

Read TeamDetail once for the lock flags and both days' rosters. Use TeamRoster with the representative SDK; AdminTeam supplies the already-fetched TeamDetail and refresh callback to TeamRosterEditor, preserving the selected day and feedback across updates. Keep exactly four constants in the submission, use the relevant day's roster, and use the latest team version. Use `useConfirmation()` from [confirmation.tsx](../src/components/confirmation.tsx) and await the boolean result before a constant lock, destructive action or discarding a draft. The root provider supplies a native keyboard-accessible modal. Handle File input with multipart and refresh the team detail after upload. Image URL is relative; use an unoptimized Next Image (as Leaderboard does) or normal browser image with same-origin requests.

### Admin operations

Call `admin.teams.list({ approvalStatus: "PENDING" })` for registrations and `admin.payments.list({ status: "PENDING" })` for review. Verify payment screenshot with the authorized evidence link before sending review. Day attendance read supplies available members and team version. Submit only changed marks and allow UNMARKED display. Use a normal link with `admin.attendance.exportCsv({ day: 1 }).url` for browser download. Round activation is a distinct action. Judge assignment PUT sends the complete desired mapping, including unaffected entries.

### Judge evaluation editor

The actual ScoreEditor fetches current round and evaluations for its ID. Display criterion max values and pre-fill an existing evaluation. Submit all scores, with version only when editing existing evaluation. Refresh on success and after active round changes. A stale round can close between form load and submit; handle ROUND_INACTIVE and load the new active round. Never calculate the official cumulative score in the browser.

### Leaderboard

Read `leaderboard.standings()` using the shared `Leaderboard` DTO and its visibility/update metadata, and pass `initial` plus `initialEtag` from Server Components so the first conditional check can return `304`. The public and admin component uses `leaderboard.live({ scope })` with [LeaderboardLiveController](../src/lib/leaderboard-realtime.ts) as the primary **Neon Realtime** update path (one sealed change-signal subscription per viewer, debounced single-flight `leaderboard.ifChanged(etag)` on change/reconnect, and automatic renewal that stops on admin `401`/`403`). When Realtime is unconfigured (`enabled: false`), disconnected, errored, stale past grace timeout, or offline, it automatically falls back to conditional HTTP polling while `document.visibilityState` is visible (~1.5s for open boards with bounded exponential backoff on transient errors, ~10s while waiting on `LEADERBOARD_PRIVATE`). A 60s conditional safety-net check guards against silently stalled connections while live. Transient errors preserve the last received board; `LEADERBOARD_PRIVATE` clears public entries and provides a Check availability button (opening immediately on Realtime publish or on the next fallback poll). Colors are the four palette variables at the top of [globals.css](../src/app/globals.css). Sizes are at the top of [leaderboard.module.css](../src/components/leaderboard.module.css), and the row and ball animations are in [leaderboard-standings.tsx](../src/components/leaderboard-standings.tsx). Display safe logoUrl/name/rank/score, format score to two decimals and retain backend ordering. Admin toggles use `admin.leaderboard.setVisibility({ public: visible })`. Avoid caching private board entries outside the current component; use the server response on refresh.

## Extending UI safely

Keep app API calls same-origin and use the domain SDK. Avoid importing `src/db`, `src/server` or provider secrets into client modules. Reuse hooks and DTOs where possible. Coordinate any new response fields with server owners, preserve role-specific projections, handle loading/empty/errors, design for mobile and test navigation guards, stale data and all event states. See [contributing](CONTRIBUTING.md) for test expectations and [project status](PROJECT_STATUS.md) for remaining UI work.
