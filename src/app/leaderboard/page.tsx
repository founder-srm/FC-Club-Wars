import { getLeaderboard } from "@/server/services/leaderboard";
import { ApiError } from "@/server/http/errors";
import { Leaderboard } from "@/components/leaderboard";
import styles from "@/components/leaderboard.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leaderboard" };
export default async function LeaderboardPage() {
  const board = await getLeaderboard().catch((error) => {
    if (error instanceof ApiError && error.code === "LEADERBOARD_PRIVATE")
      return undefined;
    throw error;
  });
  return (
    <main id="main-content" tabIndex={-1} className={styles.page}>
      <Leaderboard initial={board?.data} initialEtag={board?.etag} />
    </main>
  );
}
