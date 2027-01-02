# Architecture

Club Wars is a single full-stack Next.js application for a two-day inter-club competition. Club representatives register and manage teams, administrators manage event operations, and assigned judges submit scores. A public audience can read the leaderboard once an administrator publishes it. The backend is a working development implementation with functional integration screens. See [project status](PROJECT_STATUS.md) for release gaps and [business logic](BUSINESS_LOGIC.md) for the current event policies.

## Technology stack

| Layer                       | Implementation                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Web application             | Next.js 16.5.3 App Router, React 19.3.1, TypeScript 5.9.3 with strict checking                                          |
| Runtime and package manager | Node.js >=22, pnpm 12.30.1                                                                                              |
| Identity                    | Neon Auth, `@neon/auth` 0.9.0, server-side session lookup and same-origin SDK proxy                                     |
| Persistence                 | Neon PostgreSQL, Drizzle ORM 0.45.4, Drizzle Kit 0.31.11, node-postgres 8.23.1                                          |
| Live updates                | Neon Realtime, `@neon/realtime` 0.3.1 (optional; automatic conditional HTTP polling fallback when unconfigured)         |
| Contracts                   | Zod 4.6.7 input schemas, TypeScript DTOs                                                                                |
| Images                      | Sharp 0.35.6, private Neon Object Storage accessed through the AWS SDK S3 client                                        |
| Configuration               | Doppler CLI injecting process environment variables                                                                     |
| Tests                       | Node test runner through tsx, local PostgreSQL integration suite, Playwright browser smoke                              |
| Hosting                     | Next.js Node runtime locally; hosting decision pending, Vercel deployment path described in [deployment](DEPLOYMENT.md) |

Exact versions and commands live in [package.json](../package.json) and [pnpm-lock.yaml](../pnpm-lock.yaml).

## System boundaries

```mermaid
flowchart LR
  Browser["Browser / React UI"] --> SDK["Typed application SDK"]
  SDK -->|Same-origin HTTP, session cookie| Routes["Next.js App Router API"]
  Browser -->|Page navigation| Pages["Server-rendered layouts and pages"]
  Pages --> Session["Server session and role policy"]
  Routes --> Session
  Routes --> Validation["Zod validation and origin guard"]
  Validation --> Services["Domain services"]
  Routes --> Services
  Session --> Auth["Neon Auth HTTPS API"]
  Session --> DB[("Neon PostgreSQL")]
  Services --> DB
  Services --> Storage["Private Neon Object Storage"]
  Routes -->|DTO / error / file response| Browser
  Doppler["Doppler secrets"] --> Routes
  Doppler --> Ops["Migration / operator scripts"]
  Ops --> DB
```

The server is the authority for approval, membership, assignment, score and visibility. Client-side domain SDK functions centralize transport details and bind each route to the shared DTO and payload contract. Server-rendered pages retain direct guarded service calls and hydrate the matching client query with its initial data. The browser submits intent and displays projected data. Neon manages credentials and sessions in its managed schema; Club Wars maintains its own application access. Images are private objects served through authorization-aware application endpoints. Neon Object Storage implements the S3 protocol; the AWS SDK communicates directly with the configured Neon branch endpoint using Neon-issued credentials. See [Neon S3 compatibility](https://neon.com/docs/storage/s3-compatibility).

## Repository map

| Location                                                                | Responsibility                                                                                                 |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [src/app/](../src/app/)                                                 | App Router pages, layout guards, global styling, and public navigation                                         |
| [src/app/api/](../src/app/api/)                                         | HTTP route handlers for all modules, including the Neon Auth catch-all                                         |
| [src/contracts/](../src/contracts/)                                     | Browser-safe DTOs in `models.ts`, response/error contracts in `http.ts`, strict Zod schemas in `validation.ts` |
| [src/components/](../src/components/)                                   | Interactive reusable dashboard and fetch/mutation components                                                   |
| [src/lib/](../src/lib/)                                                 | Typed domain SDK in `api/`, Realtime controller (`leaderboard-realtime.ts`), shared HTTP transport and auth client |
| [src/server/auth/](../src/server/auth/)                                 | Provider adapter, fresh session lookup, access policy, optional actor and page guards                          |
| [src/server/http/](../src/server/http/)                                 | Handler wrappers, origin validation, bounded JSON parsing, response/error mapping                              |
| [src/server/services/](../src/server/services/)                         | Transactional domain logic and pure scoring/CSV helpers                                                        |
| [src/server/storage/](../src/server/storage/)                           | Image validation/normalization and private bucket operations                                                   |
| [src/db/](../src/db/)                                                   | Drizzle schema and lazy pooled connection                                                                      |
| [drizzle/](../drizzle/)                                                 | Versioned SQL migrations, journal and schema snapshots                                                         |
| [scripts/](../scripts/)                                                 | Local seed, staff provisioning, runtime grants, live smoke, release preflight and load test                    |
| [tests/](../tests/)                                                     | Unit and production-build HTTP integration tests                                                               |
| [.github/workflows/backend-ci.yml](../.github/workflows/backend-ci.yml) | Proposed repository CI checks using an isolated Postgres service                                               |
| `club-wars-implementation-plan/`                                        | Internal requirements, ownership, provisional decisions and phase evidence (local-only, excluded from Git)     |
| [docs/](.)                                                              | Current implementation handbook                                                                                |

## Request lifecycle

Consider `POST /api/teams/me/roster/variable` in [route.ts](../src/app/api/teams/me/roster/variable/route.ts).

1. Next.js resolves the exported `POST` handler. The [route wrapper](../src/server/http/route.ts) checks the mutation's exact Origin against configured `APP_ORIGIN`.
2. `protectedRoute("REP", …)` resolves a current Neon session via `requireActor()`, reads the app account and team and enforces the role. The handler obtains the approved team ID through `requireApprovedRepresentative`.
3. `readJson(request, addVariableSchema)` bounds and decodes the body and validates it against the shared schema.
4. `changeVariable` in [teams.ts](../src/server/services/teams.ts) starts a Drizzle transaction. `lockTeam` checks the actor's current role, locks the team row, checks current ownership/approval and resource version, then the service checks day locks, membership and capacity.
5. The service resolves or creates a same-team member, changes roster rows and increments the team version. It returns a projected `DayRoster`.
6. `jsonData` sends the DTO inside `{ data: … }` with HTTP 201 and no-store. Exceptions caught by the wrapper become the documented error envelope.

Reads may use repeatable-read, read-only transactions when assembling multiple related rows (team details, rounds, attendance, evaluation history). The leaderboard first checks visibility and current admin access against a PostgreSQL MVCC snapshot, then reuses a matching in-process result or coalesces a fresh ranking query. Auth provider routes, binary downloads and HTTP 204 responses have their own response formats.

## Account recovery, notices and audit

Password resets delegate token issuance and consumption to Neon Auth through rate-limited application endpoints. A separate administrator-only service transfers team ownership in an app transaction. PostgreSQL generates approval/payment notices and records audited business mutations in the same transaction as the originating change. The in-app inbox filters by current role, team ownership and publication time. Administrator audit reads use a dedicated paged service. These modules use the same shared Zod contracts, typed client SDK and live role checks as other features. See [authentication](AUTHENTICATION.md), [business logic](BUSINESS_LOGIC.md) and [database](DATABASE.md).

## Delegated access and round completion

A separate STAFF application role carries a versioned set of grants, evaluated by shared permission checks and revalidated under the account lock before mutations. Services maintain private projections and reuse the existing domain APIs. Closing or switching an active round validates missing scoring work inside the event transaction, using eligibility and assignment plus the stored rubric scores. Explicit administrator exceptions persist reason and count for the audit trail. Refer to [authentication](AUTHENTICATION.md), [business logic](BUSINESS_LOGIC.md) and [database](DATABASE.md).

## Architectural choices and rationale

- **Modular monolith.** App Router handlers delegate to domain services. This minimizes separate service deployment and cross-origin configuration while keeping business logic reusable inside the server.
- **Separate identity from access.** A valid provider account can exist before a Club Wars registration. Provisioning, revocation and approval are represented in the application database and can be rechecked on every request.
- **DTO projection.** The contracts contain only data required by callers, shielding clients from physical database columns, object keys, provider internals and credentials. Deliberate DTO changes require consumer review.
- **Layered validation.** Zod covers transport shape, services enforce cross-row business rules, and PostgreSQL constraints cover relational integrity. UI affordances help users but enforcement lives at the server.
- **Locks and optimistic versions.** [access.ts](../src/server/services/access.ts) centralizes row locking and version checks. A team row serializes roster, approval, payment and attendance changes. Round, assignment and visibility changes take an exclusive lock on the seeded singleton event row. Score submissions take a shared event lock and an exclusive target-team lock, allowing independent teams to score concurrently while preserving event consistency.
- **Historical records.** Team archive, judge deactivation, retained member/evidence rows and attendance snapshots preserve event history. Current evaluations are replaced atomically rather than accumulated.
- **Private media proxy.** Normalized WebP objects live in private storage. The service authorizes access and sends no-store binary responses. Storage and database operations span two systems, so cleanup checks database references after failure.
- **Neon Realtime with conditional polling fallback.** Leaderboard reads use snapshot-keyed caching, an uncached authorization gate, single-flight ranking computation and ETag support. Leaderboard timestamps are scoped to eligible teams and public team fields, visibility, rounds and eligible evaluations. When `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` are configured together, `POST /api/leaderboard/live` seals a single lightweight change-signal query (never touching RLS-enabled `app_users` and gating private metadata on `leaderboard_public`). [LeaderboardLiveController](../src/lib/leaderboard-realtime.ts) maintains one WebSocket subscription per viewer with automatic renewal, reconnect resync, offline handling and automatic failover to conditional `If-None-Match` (`304`) HTTP polling when Realtime is unavailable or unconfigured (neither variable set). A low-cost 60s conditional safety check protects against silently stalled connections. Audience capacity requires staging verification.
- **Integer scores and exact ranks.** Hundredths in PostgreSQL and rational BigInt arithmetic in `rankTeams` avoid floating-point tie drift.

These choices reflect the implementation and provisional development decisions recorded in the `club-wars-implementation-plan/06_DECISIONS.md`. See [database constraints](DATABASE.md), [authentication](AUTHENTICATION.md), [API contract](API_REFERENCE.md) and [contribution workflow](CONTRIBUTING.md) for extension patterns.
