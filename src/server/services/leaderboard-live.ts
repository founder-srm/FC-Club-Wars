import "server-only";
import { createRealtime, rawSql, type RealtimeServer } from "@neon/realtime/server";
import type {
  LeaderboardLiveConfig,
  LeaderboardLiveScope,
  Me,
} from "@/contracts/models";
import { requireRole } from "@/server/auth/policy";
import { getRealtimeEnv } from "@/server/env";

// Signal rows carry only aggregate timestamps/counts — never scores, IDs, or names.
// Neither query touches `app_users` (which has RLS enabled and is unsupported by Realtime).
export type LeaderboardSignalRow = {
  id: number;
  is_public: boolean;
  settings_at: Date | string | null;
  teams_at: Date | string | null;
  teams_count: string | number | null;
  rounds_at: Date | string | null;
  rounds_count: string | number | null;
  evaluations_at: Date | string | null;
  evaluations_count: string | number | null;
};

// Public signal gates all non-settings aggregates behind `leaderboard_public = true`
// so hidden boards never emit timing or row-count metadata for private mutations.
export const PUBLIC_LEADERBOARD_SIGNAL_QUERY = rawSql<LeaderboardSignalRow>(
  `SELECT s.id, s.leaderboard_public AS is_public, s.updated_at AS settings_at,
    CASE WHEN s.leaderboard_public THEN
      (SELECT MAX(t.public_changed_at) FROM public.teams t WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL)
    END AS teams_at,
    CASE WHEN s.leaderboard_public THEN
      (SELECT COUNT(*)::bigint FROM public.teams t WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL)
    END AS teams_count,
    CASE WHEN s.leaderboard_public THEN
      (SELECT MAX(r.updated_at) FROM public.rounds r)
    END AS rounds_at,
    CASE WHEN s.leaderboard_public THEN
      (SELECT COUNT(*)::bigint FROM public.rounds r)
    END AS rounds_count,
    CASE WHEN s.leaderboard_public THEN
      (SELECT MAX(e.updated_at) FROM public.evaluations e JOIN public.teams t ON t.id = e.team_id WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL)
    END AS evaluations_at,
    CASE WHEN s.leaderboard_public THEN
      (SELECT COUNT(*)::bigint FROM public.evaluations e JOIN public.teams t ON t.id = e.team_id WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL)
    END AS evaluations_count
  FROM public.event_settings s
  WHERE s.id = 1`,
);

export const ADMIN_LEADERBOARD_SIGNAL_QUERY = rawSql<LeaderboardSignalRow>(
  `SELECT s.id, s.leaderboard_public AS is_public, s.updated_at AS settings_at,
    (SELECT MAX(t.public_changed_at) FROM public.teams t WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL) AS teams_at,
    (SELECT COUNT(*)::bigint FROM public.teams t WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL) AS teams_count,
    (SELECT MAX(r.updated_at) FROM public.rounds r) AS rounds_at,
    (SELECT COUNT(*)::bigint FROM public.rounds r) AS rounds_count,
    (SELECT MAX(e.updated_at) FROM public.evaluations e JOIN public.teams t ON t.id = e.team_id WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL) AS evaluations_at,
    (SELECT COUNT(*)::bigint FROM public.evaluations e JOIN public.teams t ON t.id = e.team_id WHERE t.approval_status = 'APPROVED' AND t.archived_at IS NULL) AS evaluations_count
  FROM public.event_settings s
  WHERE s.id = 1`,
);

let cachedServer: { key: string; server: RealtimeServer<never> } | undefined;

function getRealtimeServer(secret: string, db: string): RealtimeServer<never> {
  const key = `${db}\0${secret}`;
  if (cachedServer?.key !== key) {
    cachedServer = {
      key,
      server: createRealtime({
        secret,
        db,
        // Never leak database schema details to public or client subscribers.
        debugMode: false,
      }),
    };
  }
  return cachedServer.server;
}

export async function sealLeaderboardSignal(
  scope: LeaderboardLiveScope,
  actor?: Me,
): Promise<LeaderboardLiveConfig> {
  if (scope === "admin") {
    if (!actor) throw new Error("Administrator actor is required.");
    requireRole(actor, "ADMIN");
  }
  const env = getRealtimeEnv();
  if (!env) return { enabled: false };

  const query =
    scope === "admin"
      ? ADMIN_LEADERBOARD_SIGNAL_QUERY
      : PUBLIC_LEADERBOARD_SIGNAL_QUERY;
  const sealed = await getRealtimeServer(env.secret, env.db).seal({ query });
  return {
    enabled: true,
    url: env.url,
    sealed: {
      capability: sealed.capability,
      expiresAt: sealed.expiresAt,
      queryFingerprint: sealed.queryFingerprint,
    },
  };
}
