import { requireDashboardPage } from "@/server/auth/pages";
import { getLeaderboard } from "@/server/services/leaderboard";
import { Leaderboard } from "@/components/leaderboard";
export const metadata = { title: "Leaderboard administration" };
export default async function AdminLeaderboardPage() {
  const actor = await requireDashboardPage("/admin");
  const board = await getLeaderboard(actor);
  return (
    <>
      <h1>Leaderboard administration</h1>
      <Leaderboard admin initial={board.data} initialEtag={board.etag} />
    </>
  );
}
