# Getting started

## Prerequisites

- Node.js 22 or later (CI uses Node 24), pnpm 12.30.1.
- Doppler CLI, permission to the development config, and a Neon development environment if using live dependencies.
- PostgreSQL 16 or compatible, psql, OpenSSL and local socket access for isolated integration tests.
- Playwright Chromium for the optional browser tests (`pnpm exec playwright install chromium`), or an installed Chrome selected with `PLAYWRIGHT_CHANNEL=chrome`.

From the project root:

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
```

Use the version pinned by [package.json](../package.json). If necessary install the specified pnpm release through your Node toolchain.

## Doppler configuration

Install the [Doppler CLI](https://docs.doppler.com/docs/install-cli) and authenticate with your own authorized account. The checked-in [doppler.yaml](../doppler.yaml) points to project `fc-club-wars`, config `dev`. Development secrets have been imported and verified against Neon Auth, PostgreSQL and object storage.

```sh
doppler login
doppler setup --no-interactive
doppler run --no-fallback -- pnpm release:check
pnpm dev:doppler
```

The preflight reads the target database and storage and expects an inactive event and private board. It may report a deliberate development event state. The dev script expands to `doppler run -- pnpm dev`. Next.js reads the injected environment directly. The former application `.env.local` was retired. An ignored `.env.demo.local` may exist on the original developer's machine for demo login credentials; it is local account information and is not required for configuration.

For asset storage, select the same branch in the Neon Console and open **Connect → Storage**. The private bucket is `club-wars-private` in development. Copy Neon's S3 connection parameters into Doppler under the `AWS_*` variable names listed below. Those names are part of the S3 client convention, and Neon issues the credentials. No AWS account or AWS IAM setup is required. See [Neon storage authentication](https://neon.com/docs/storage/authentication).

### Variable reference

Use [.env.example](../.env.example) as a names-only setup checklist. Obtain real values for the selected branch from an authorized operator or the provider console and store them in Doppler. Avoid printing secret values. All provider credentials remain server-side; no secret belongs in a `NEXT_PUBLIC_*` variable.

| Variable                                    | Consumer and purpose                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                              | Runtime pooled PostgreSQL URL, restricted application role. Validated lazily by `getDatabaseUrl`.                                                                                                                                                                                                                                                                        |
| `DATABASE_URL_UNPOOLED`                     | Direct migration/operations role URL for Drizzle, provisioning and release check.                                                                                                                                                                                                                                                                                        |
| `NEON_BRANCH`                               | Target branch name; development-only smoke / load and production preflight guards.                                                                                                                                                                                                                                                                                       |
| `NEON_BRANCH_ID`                            | Provider branch metadata; useful for verifying configuration, no application runtime use.                                                                                                                                                                                                                                                                                |
| `PRODUCTION_NEON_BRANCH`                    | Set only for production preflight: the explicitly confirmed branch name must equal NEON_BRANCH.                                                                                                                                                                                                                                                                          |
| `NEON_AUTH_BASE_URL`                        | Branch-specific HTTPS Auth API, validated by `getAuthEnv`.                                                                                                                                                                                                                                                                                                               |
| `NEON_AUTH_COOKIE_SECRET`                   | Random server cookie-signing secret, at least 32 characters; generate privately with `openssl rand -base64 32` and store in Doppler.                                                                                                                                                                                                                                     |
| `NEON_AUTH_JWKS_URL`                        | May be present from provider environment import; current sessions use the SDK, so no JWT/JWKS consumer in app code.                                                                                                                                                                                                                                                      |
| `NEON_REALTIME_URL`                         | Optional branch-specific Neon Realtime endpoint URL (`wss://` or `https://` in production). Must be set together with `NEON_REALTIME_SECRET`; when neither is set, the leaderboard falls back to conditional HTTP polling.                                                                                                                                                |
| `NEON_REALTIME_SECRET`                      | Optional server-only Neon Realtime capability-signing secret (never expose via `NEXT_PUBLIC_*`). Must be set together with `NEON_REALTIME_URL`; when neither is set, the leaderboard falls back to conditional HTTP polling.                                                                                                                                              |
| `APP_ORIGIN`                                | Exact browser origin, e.g. `http://localhost:3000` for dev, HTTPS for production. No trailing slash/path.                                                                                                                                                                                                                                                                |
| `REGISTRATION_CLIENT_IP_HEADER`             | Trusted ingress header containing one client IP (required for production signup outside Vercel); Vercel automatically uses x-vercel-forwarded-for. Configure a self-hosted proxy to overwrite the chosen header and prevent direct bypass. Missing or invalid values fail production anonymous signup closed. Local development without an ingress uses the email quota. |
| `STORAGE_BUCKET`                            | Private branch-scoped bucket name.                                                                                                                                                                                                                                                                                                                                       |
| `AWS_REGION`                                | Storage signing region.                                                                                                                                                                                                                                                                                                                                                  |
| `AWS_ENDPOINT_URL_S3`                       | S3-compatible endpoint from storage provider.                                                                                                                                                                                                                                                                                                                            |
| `AWS_ACCESS_KEY_ID`                         | Private object storage access identity.                                                                                                                                                                                                                                                                                                                                  |
| `AWS_SECRET_ACCESS_KEY`                     | Private object storage credential.                                                                                                                                                                                                                                                                                                                                       |
| `TEST_DATABASE_URL`                         | Loopback PostgreSQL test database connection; seed/integration only.                                                                                                                                                                                                                                                                                                     |
| `SMOKE_BROWSER`                             | Optional `1` to include Chrome in the live smoke.                                                                                                                                                                                                                                                                                                                        |
| `LOAD_CONCURRENCY`, `LOAD_DURATION_SECONDS` | Explicit nonproduction audience simulation parameters.                                                                                                                                                                                                                                                                                                                   |

For a separate environment, create or select the appropriate Doppler config, obtain branch-specific URLs and credentials, generate a distinct cookie secret, set its origin and trusted domains, and verify the config selection before running an environment-dependent command. See [Doppler CLI docs](https://docs.doppler.com/docs/cli) and [deployment](DEPLOYMENT.md).

## Database and sample accounts

The shared Neon `development` branch has migrations 0000–0009 applied. All ten SQL hashes, the deferred roster-limit triggers, and the restricted runtime grants are verified on `development` (note that `pnpm release:check` expects a private leaderboard and no active rounds, so it may fail when the shared dev branch is in an active test state). The delegated staff and round-completion features have also passed a live synthetic smoke against this branch. For a fresh approved development branch, review schema changes and apply them with the direct URL from that branch's Doppler config.

```sh
doppler run -- pnpm db:migrate
```

See [database](DATABASE.md) for schema, migration generation and grants. The branch also needs managed Neon Auth and private storage configured.

A new representative can use `/register` and sign in. An admin must approve the resulting pending team. Staff need an existing provider identity first, followed by an authorized operator grant:

```sh
doppler run -- pnpm db:provision '<neon-auth-user-id>' ADMIN
doppler run -- pnpm db:provision '<neon-auth-user-id>' JUDGE
```

Use the corresponding identity's own credentials on `/login`. Ask the authorized development operator for existing demo account access if needed. The local SQL seed is for mock identities and does not create usable live Neon Auth credentials. [Authentication](AUTHENTICATION.md) explains account lifecycle and provisioning.

## Run and exercise the application

```sh
pnpm dev:doppler
```

Open [http://localhost:3000](http://localhost:3000). Visit `/register`, then `/login`; `/dashboard` redirects according to current access. Follow the event flow from approved registration through roster entry, manual judge assignment, active round, evaluation and leaderboard publish. See [business workflows](BUSINESS_LOGIC.md) and [frontend integration](FRONTEND_INTEGRATION.md).

For production-style building and start:

```sh
pnpm build
doppler run -- pnpm start
```

The start command requires a config whose browser origin uses HTTPS. Use a suitable HTTPS local proxy or a deployed development host to exercise production cookies and writes. Ordinary HTTP localhost development uses `pnpm dev:doppler`.

## Quality commands

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm db:check
pnpm audit --audit-level high
pnpm build
```

`typecheck` runs Next route type generation before TypeScript. Build and unit checks need no real provider secret because server connections are lazy. Unit tests exercise role policy, strict validation, origin, error response, scoring, CSV and image decoding.

### Isolated PostgreSQL integration

Use a local PostgreSQL connection whose owner can create databases and LOGIN roles. Export `TEST_DATABASE_URL` with the loopback connection string. Keep this sequence outside a shared Doppler config.

```sh
pnpm build
pnpm test:integration
```

Set `TEST_BROWSER=1` when running `pnpm test:integration` to exercise optional browser regressions with a temporary loopback HTTPS ingress. By default Playwright uses its installed Chromium; select system Chrome with `PLAYWRIGHT_CHANNEL=chrome`.

The integration harness creates its own disposable database and runtime LOGIN role using the configured local database owner, runs migrations and the seed, then drops only its generated resources. Repeated runs can use the same configured base database. The seed itself requires a loopback database, populates synthetic staff and pending/approved/rejected representative records and leaves the event empty. On a separate clean local DB, `pnpm db:seed --event` optionally inserts two illustrative inactive rounds, four shared members and one variable per day, and an assignment.

[test foundation](../tests/foundation.integration.ts) runs the built app against real PostgreSQL, a temporary HTTPS auth stub and an HTTP S3 stub. It creates fixture provider users and exercises HTTP, persistence, concurrency and authorization. The harness automatically creates, migrates, seeds and removes a fresh scratch database per run. The supplied base connection must be a local owner with CREATEDB and CREATEROLE privileges.

### Live development checks

With the development app already running at the configured local origin:

```sh
doppler run -- pnpm smoke:neon
doppler run -- pnpm smoke:ui
```

The smoke deliberately creates synthetic provider identities, teams, round, evaluations and objects on `development`. It finishes with its round inactive and the leaderboard private. Use it on an agreed disposable development event, never an ongoing event. The browser option tests mobile interaction and visibility refresh in Chromium. It can also be enabled with `SMOKE_BROWSER=1` and `smoke:neon`. The optional event seed refuses to overwrite an edited fixture roster; use a fresh isolated database when prototyping.

## Troubleshooting

| Symptom                               | Check                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Missing runtime variables             | Verify authenticated Doppler session and project/config selection. Run app through `pnpm dev:doppler`.                    |
| Mutation responds 403                 | Match browser scheme, hostname and port exactly to `APP_ORIGIN`. Provider trusted domains must also allow the deployment. |
| Sign-in works but access is denied    | Check branch-specific `app_users` provisioning and representative team status; provider sign-in alone grants no role.     |
| Missing relation or permission denied | Verify migration history and the runtime SQL grants on the selected branch.                                               |
| API returns 500 on upload             | Verify branch bucket access, endpoint and credentials without logging values.                                             |
| Build/type errors                     | Reinstall with frozen lockfile if needed, check Node/pnpm versions, then run `pnpm typecheck`.                            |
| Integration setup fails               | Verify local PostgreSQL, fresh database, OpenSSL, built app and test socket access.                                       |

For releases and branch isolation see [deployment](DEPLOYMENT.md).
