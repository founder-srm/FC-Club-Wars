# Deployment and environments

The development environment has been provisioned and exercised with Neon Auth, PostgreSQL, restricted runtime credentials, private object storage and Doppler. The upstream GitHub repository is `founder-srm/FC-Club-Wars`; Rudransh’s working fork is `7Biscuits/FC-Club-Wars`, with `main` as the branch for his changes. Hosted GitHub Actions checks have passed for the high- and medium-severity remediations. A production host and staging deployment remain pending. This guide describes the existing scripts and a **proposed Vercel deployment path**.

## Environment isolation

| Environment                                         | Database / Auth                                                                      | Object storage                                 | Config and usage                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Local app with live development services (existing) | Dedicated Neon project FC-Club-Wars, development branch, Singapore                   | Private development bucket                     | Doppler fc-club-wars/dev, exact local origin, synthetic development accounts       |
| Local/CI integration (existing)                     | Disposable loopback PostgreSQL and HTTPS Auth stub                                   | Local S3-compatible stub                       | Isolated process environment from test harness                                     |
| Staging (to provision)                              | Separate branch/project and Auth endpoint with synthetic event data                  | Separate private bucket and scoped credentials | Separate Doppler runtime and migration configurations, stable HTTPS staging domain |
| Production (to approve/provision)                   | Approved isolated target, managed Auth, separate runtime and direct operations roles | Production-only private bucket                 | Separate production runtime and migration configurations and approved HTTPS domain |

The default Neon main branch was reserved for the approved release in `club-wars-implementation-plan/phases/P05_P06_INTEGRATION_RELEASE_HANDOFF.md`. Confirm resource targets before running operational commands. Do not share production participant data, sessions, cookie secrets or object credentials with development.

## Provision a target environment

1. Obtain the approved Neon branch (or isolated project). Set up Neon Auth for the intended host and configure trusted domains. Obtain the direct migration connection and a restricted pooled runtime connection.
2. Create a private Neon Object Storage bucket on the selected Neon branch. Create Neon-issued credentials with `storage:read` and `storage:write` scopes. The application uses PutObject/GetObject/DeleteObject and release preflight uses ListObjectsV2. Copy the Neon S3 endpoint, region and access settings for that branch into Doppler. Neon provides AWS-standard variable names and the app uses path-style S3 addressing. See [Neon storage authentication](https://neon.com/docs/storage/authentication).
3. Store the names listed in [getting started](GETTING_STARTED.md#variable-reference) in scoped Doppler configs. Generate a distinct session cookie secret for the environment. Set `APP_ORIGIN` to the exact deployed HTTPS origin. Keep the migration-owner URL in the separately scoped operator configuration. For Neon Realtime live leaderboard updates (requires PostgreSQL 18+ with Realtime enabled on the branch), configure both `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` together and add the exact deployment origin to the branch's Realtime `allowed_origins`. Both variables must be set together; when neither is set, the leaderboard automatically falls back to conditional HTTP polling. For production signup on a self-hosted ingress configure REGISTRATION_CLIENT_IP_HEADER to a header the proxy overwrites with a single verified client IP. Do not trust client-supplied forwarding headers or expose the backend directly. Vercel uses its x-vercel-forwarded-for header automatically. See [Vercel request headers](https://vercel.com/docs/headers/request-headers).
4. Run reviewed schema migrations and the [runtime grants](DATABASE.md#runtime-database-role) before first runtime deployment. Provision authorized staff provider identities and app roles.
5. Verify connectivity and migration state using preflight below.

For provider details see [Neon branch documentation](https://neon.com/docs/introduction/branching), [Neon Auth Next.js quickstart](https://neon.com/docs/auth/quick-start/nextjs-api-only), and [Doppler integrations](https://docs.doppler.com/docs/vercel).

## Vercel setup (proposed, after host approval)

1. Import the agreed Git repository into Vercel. Select Next.js framework preset, repository root, compatible Node.js runtime (CI uses 24), pinned pnpm and the package build command `pnpm build`. Use default Next.js output handling; the application requires a Node-capable server runtime for pg, Sharp and provider calls.
2. Create a stable Preview staging domain. Vercel Preview deployments can have different generated URLs; each deployment that handles writes must match its own exact `APP_ORIGIN` and Neon Auth trusted domain. Prefer the agreed canonical staging origin, with separate branch configuration for other preview origins if needed.
3. In Doppler project settings select the Vercel integration, authorize it, select the Vercel team/project, target environment and corresponding Doppler config. Sync secret-type variables from the runtime-only config. Configure each environment separately, with production credentials restricted to Production. Environment changes apply to subsequent deployments. See [Doppler Vercel integration](https://docs.doppler.com/docs/vercel) and [Vercel environment variables](https://vercel.com/docs/environment-variables).
4. Use Vercel's Next.js integration and preserve Node runtime, no-store API semantics and same-origin provider proxy. Choose a function region near the database and confirm provider/storage connectivity. See [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build) and [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs).
5. Deploy staging, test real provider session cookies, authenticated writes, restricted role queries, object uploads/downloads and public board hiding. Vercel's first deployment uses Production variables, so configure an initial non-live test project or equivalent approved isolated setup before connecting an actual production config. See [Vercel deployments](https://vercel.com/docs/deployments).
6. Review instance connection limits: the app creates a Pool with five connections per server process, so use Neon pooled URL and measure concurrent instance/database pressure under agreed traffic. The leaderboard query and global event write lock need real staging load verification.

### Image payload compatibility

Vercel's default function payload ceiling is 4.5 MB. The app now enforces 4 MiB per image plus 64 KiB multipart overhead (4,259,840 bytes), within that default ceiling. Downloads use S3 response streaming rather than full buffering, including legacy stored images. Boundary-size and legibility checks still need validation on the selected staging host. See [Vercel function limits](https://vercel.com/docs/functions/limitations).

## CI/CD and migration process

[backend-ci.yml](../.github/workflows/backend-ci.yml) is supplied for pushes and pull requests. It provisions PostgreSQL 16, uses commit-pinned actions and Node 24, grants read-only repository access, cancels superseded same-ref runs and limits jobs to 20 minutes. It runs frozen install, high-severity dependency audit, Drizzle migration consistency check, lint, typecheck, unit tests, production build, local migration/seed and integration tests. It uses isolated test credentials and no live Doppler secrets. The integration harness creates a disposable database and restricted non-owner runtime role, applies migrations/grants, asserts the role cannot insert an administrator, exercises the routes, and removes only its generated resources.

This is a quality-check workflow. There is no automatic production migration or deployment job in the repository. Proposed release order:

1. Apply the [schema review workflow](DATABASE.md#development-branch-workflow) and validate against local and synthetic staging data. Verify forward compatibility and have an approved backup/restore plan. Keep SQL migration history immutable.
2. With an explicitly selected operations config, run:

```sh
doppler run -- pnpm db:migrate
doppler run --no-fallback -- pnpm release:check
```

The commands above assume the proper target is already selected in the directory. Alternatively specify `--project` and `--config` for the intended operations environment when invoking Doppler. Use read-only config-scoped service tokens for automated secret retrieval, with restricted access. Keep direct schema-owner credentials out of serving functions.

3. Test a staging deployment using the actual host, provider, private storage and event workflows. Run a synthetic rehearsal with the dashboard owners. Validate visibility, scoring, attendance export and recovery flows plus upload boundary tests.
4. Agree expected audience concurrency/latency and use `LOAD_CONCURRENCY`, `LOAD_DURATION_SECONDS` with `doppler run -- pnpm load:leaderboard` on the explicitly approved published synthetic nonproduction board. The script measures request duration percentiles and failures. Restore event privacy afterwards.
5. Obtain owner signoff for provisional rules, migrations, provisioning, production credentials, UAT, hosting and recovery. On the approved inactive production target set PRODUCTION_NEON_BRANCH to the exact selected branch name and run `doppler run --no-fallback -- pnpm release:check --production`. Deploy/promote approved code with Production runtime config; perform authorized checks on real host before launch.

### Release preflight

[scripts/release-check.ts](../scripts/release-check.ts) checks required configuration names, Auth HTTPS, cookie secret length, direct migration URL, exact migration hashes, private leaderboard, no active rounds and counts recognized synthetic records. In production mode it requires HTTPS origin, an exact PRODUCTION_NEON_BRANCH confirmation matching NEON_BRANCH, distinct runtime and migration role names, and no recognized synthetic fixtures. It reports administrator counts for review and audits protected table privileges, account RLS, managed Auth access, and forbidden truncation. It also checks runtime privilege separation when roles differ or production mode applies, and lists the private bucket. It does not run a real sign-in, verify all object operations, or substitute for staging acceptance. This check is for pre-event state.

## Staff permissions and round-completion rollout

Apply migration 0008 and the checked-in runtime grant script to an authorized target before releasing code that reads the new columns. Verify the exact migration history and restricted grants with release preflight. Test delegated access and revocation using synthetic STAFF accounts. Confirm the eligible-team completion policy and explicit administrator exception procedure with event owners before production. Existing ADMIN and JUDGE account access is preserved, and STAFF provisioning uses existing managed identities.

## Account recovery, notifications and audit rollout

Apply migration 0007 and rerun the restricted runtime grants before releasing the new routes. Verify managed Neon Auth password-reset email delivery on an authorized staging identity, the allowlisted callback at the exact application origin (`/reset-password`), token expiry/replay protection, password policy and revocation of prior sessions on reset. Configure trusted ingress IP forwarding for recovery rate limits. Do not record links or reset tokens in access logs or support reports. Representative transfer requires an existing verified provider identity and removes application access from the previous representative atomically.

Scheduled notices are queried by publication timestamp, so this implementation needs no notification worker or external delivery credentials. Confirm event deadlines and audience choices before publishing. The audit log retains application business history from migration time onward. Review retention, access and backup handling with the data owner. Public and runtime audit writes are revoked; direct owner operations can produce events without an application actor.

## Recovery and operations

Before release, review database backup/restore and object lifecycle with the operator. Neon point-in-time restoration can also affect managed Auth data; storage objects require independent reconciliation. The recorded rehearsal restored only synthetic application data into a fresh local DB. Do not assume it covers production sessions, evidence or provider backups. See [Neon branch restore](https://neon.com/docs/postgres/backup-restore/branch-restore).

- For an operational incident during scoring, authorized admins can deactivate the active round and hide public leaderboard, preserving submitted records.
- Roll back code to a compatible reviewed deployment only after considering applied migrations. Schema rollback or point-in-time restore requires explicit owner approval and an impact assessment on fresh registration/score/payment history.
- Recover object/database references together. `deleteUnreferenced` has best-effort cleanup; no background object reconciler is implemented.
- Record affected environment, safe request IDs, symptom and recovery action. Do not include secrets or participant evidence in incident reports.

See the `club-wars-implementation-plan/OPERATOR_RUNBOOK.md` for event controls, escalation and rehearsal details, and [project status](PROJECT_STATUS.md) for release readiness.
