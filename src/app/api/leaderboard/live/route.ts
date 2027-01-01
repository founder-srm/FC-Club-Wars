import { leaderboardLiveSchema } from "@/contracts/validation";
import { requireActor } from "@/server/auth/session";
import { jsonData } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { readJson } from "@/server/http/validation";
import { sealLeaderboardSignal } from "@/server/services/leaderboard-live";

export const POST = route(async (request) => {
  const input = await readJson(request, leaderboardLiveSchema);
  const actor = input.scope === "admin" ? await requireActor() : undefined;
  return jsonData(await sealLeaderboardSignal(input.scope, actor));
});
