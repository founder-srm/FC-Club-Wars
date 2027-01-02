"use client";

import { useConfirmation } from "@/components/confirmation";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Leaderboard as Board } from "@/contracts/models";
import { clubWarsApi, ClientApiError } from "@/lib/api";
import {
  LeaderboardLiveController,
  type LeaderboardTransportMode,
} from "@/lib/leaderboard-realtime";
import { FetchState, Feedback, useMutation } from "./api-state";
import { boardFont } from "@/app/fonts";
import { Standings } from "./leaderboard-standings";
import styles from "./leaderboard.module.css";

const theme = `${boardFont.variable} ${styles.theme}`;

// How often to check if a private board is out yet when Realtime is unavailable.
const WAITING_MS = 10_000;
// Base fallback poll interval when Realtime is unavailable/disconnected.
const FALLBACK_POLL_MS = 1_500;
// Coalesce rapid bursts of Realtime score notifications into one conditional GET.
const SIGNAL_DEBOUNCE_MS = 150;
// Low-cost conditional (If-None-Match / 304) safety check while Realtime reports live,
// preventing permanent staleness if a network proxy silently stalls the WebSocket.
const SAFETY_SYNC_MS = 60_000;

function isTransient(error: Error) {
  return (
    error instanceof ClientApiError &&
    (error.status === 0 || error.status === 429 || error.status >= 500)
  );
}

function isAuthError(error: Error) {
  return (
    error instanceof ClientApiError &&
    (error.status === 401 || error.status === 403)
  );
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function updatedLabel(updatedAt: string | null) {
  if (!updatedAt) return "No updates yet";
  const time = new Date(updatedAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Updated ${time}`;
}

function Screen({
  board,
  stale,
  onPress,
  children,
}: {
  board: Board | null;
  stale: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`${theme} ${styles.screen}`}
      data-open={!!board}
      data-stale={stale}
    >
      <header className={styles.lid}>
        <div className={styles.lidText}>
          <h1>Leaderboard</h1>
          <p>{board ? updatedLabel(board.updatedAt) : "Club Wars 2027"}</p>
        </div>
      </header>
      <div className={styles.band}>
        <button
          type="button"
          className={styles.button}
          onClick={onPress}
          aria-label={board ? "Refresh standings" : "Check availability"}
        >
          {/* New key, new blink. */}
          <span key={board?.updatedAt} className={styles.light} />
        </button>
      </div>
      <div className={styles.tray}>{children}</div>
    </div>
  );
}

export function Leaderboard({
  admin = false,
  initial,
  initialEtag,
}: {
  admin?: boolean;
  initial?: Board;
  initialEtag?: string | null;
}) {
  const confirm = useConfirmation();
  const [board, setBoard] = useState<Board | null>(initial ?? null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(!initial);
  const [mode, setMode] = useState<LeaderboardTransportMode>("connecting");
  // Incrementing triggers the polling scheduler after each settled request.
  const [settleTick, setSettleTick] = useState(0);

  const etagRef = useRef<string | null>(initialEtag ?? null);
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const failuresRef = useRef(0);
  const authStoppedRef = useRef(false);
  const mountedRef = useRef(true);
  const hasInitialRef = useRef(initial !== undefined);
  const controllerRef = useRef<LeaderboardLiveController | null>(null);

  const syncBoard = useCallback(
    async (manual = false): Promise<void> => {
      if (!mountedRef.current) return;
      if (authStoppedRef.current && !manual) return;
      if (manual) authStoppedRef.current = false;

      if (inFlightRef.current) {
        if (manual) {
          abortRef.current?.abort();
        } else {
          // Coalesce signals arriving while a request is already in flight into
          // one trailing conditional sync once the current request completes.
          pendingResyncRef.current = true;
          return;
        }
      }

      let useFullFetch = manual;
      let shouldContinue = true;
      while (shouldContinue) {
        shouldContinue = false;
        const seq = ++requestSeqRef.current;
        const controller = new AbortController();
        abortRef.current = controller;
        inFlightRef.current = true;
        const currentEtag = etagRef.current;

        try {
          if (currentEtag && !useFullFetch) {
            const result = await clubWarsApi.leaderboard.ifChanged(
              currentEtag,
              { signal: controller.signal },
            );
            if (!mountedRef.current || seq !== requestSeqRef.current) return;
            failuresRef.current = 0;
            if (result.notModified) {
              if (result.etag) etagRef.current = result.etag;
              setError(null);
              setLoading(false);
            } else {
              etagRef.current = result.etag;
              setBoard(result.data);
              setError(null);
              setLoading(false);
            }
          } else {
            const result = await clubWarsApi.leaderboard
              .standings()
              .fetch({ signal: controller.signal });
            if (!mountedRef.current || seq !== requestSeqRef.current) return;
            failuresRef.current = 0;
            etagRef.current = result.etag;
            setBoard(result.data);
            setError(null);
            setLoading(false);
          }
        } catch (failure) {
          if (
            !mountedRef.current ||
            seq !== requestSeqRef.current ||
            isAbortError(failure)
          )
            return;
          const err =
            failure instanceof Error ? failure : new Error("The request failed.");
          if (
            !admin &&
            err instanceof ClientApiError &&
            err.code === "LEADERBOARD_PRIVATE"
          ) {
            failuresRef.current = 0;
            etagRef.current = null;
            setBoard(null);
            setError(err);
            setLoading(false);
          } else if (isTransient(err)) {
            failuresRef.current += 1;
            setError(err);
            setLoading(false);
          } else {
            failuresRef.current = 0;
            if (admin && isAuthError(err)) {
              authStoppedRef.current = true;
              controllerRef.current?.stop();
            }
            setError(err);
            setLoading(false);
          }
        } finally {
          if (seq === requestSeqRef.current) {
            inFlightRef.current = false;
            abortRef.current = null;
            if (mountedRef.current) {
              if (pendingResyncRef.current && !authStoppedRef.current) {
                pendingResyncRef.current = false;
                useFullFetch = false;
                shouldContinue = true;
              } else {
                setSettleTick((tick) => tick + 1);
              }
            }
          }
        }
      }
    },
    [admin],
  );

  const scheduleSignalSync = useCallback(
    (immediate = false) => {
      if (!mountedRef.current || authStoppedRef.current) return;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
      if (immediate) {
        void syncBoard();
        return;
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = undefined;
        void syncBoard();
      }, SIGNAL_DEBOUNCE_MS);
    },
    [syncBoard],
  );

  // Track mount lifetime and clean up in-flight requests/timers on unmount.
  useEffect(() => {
    mountedRef.current = true;
    // Initial fetch when no SSR board was provided (e.g., private initial load).
    if (!hasInitialRef.current) {
      void syncBoard(true);
    }
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      inFlightRef.current = false;
      pendingResyncRef.current = false;
      abortRef.current?.abort();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
    };
  }, [syncBoard]);

  // Single Neon Realtime signal subscription with automatic failover to polling.
  useEffect(() => {
    const scope = admin ? "admin" : "public";
    const live = new LeaderboardLiveController({
      hasInitialData: hasInitialRef.current,
      fetchLive: (options) => clubWarsApi.leaderboard.live({ scope }, options),
      onSignal: (reason) => {
        if (
          typeof document !== "undefined" &&
          document.visibilityState !== "visible"
        )
          return;
        scheduleSignalSync(reason !== "change");
      },
      onModeChange: (nextMode) => {
        if (mountedRef.current) setMode(nextMode);
      },
      onAuthError: (authErr) => {
        if (!mountedRef.current) return;
        authStoppedRef.current = true;
        setError(authErr);
        setLoading(false);
      },
    });
    controllerRef.current = live;
    live.start();
    return () => {
      controllerRef.current = null;
      live.stop();
    };
  }, [admin, scheduleSignalSync]);

  const privateBoard =
    !admin &&
    error instanceof ClientApiError &&
    error.code === "LEADERBOARD_PRIVATE";
  const retryable = !error || isTransient(error);

  // Automatic conditional HTTP polling fallback + low-cost live safety sync.
  useEffect(() => {
    if (
      authStoppedRef.current ||
      mode === "auth_error" ||
      mode === "offline" ||
      !(retryable || privateBoard)
    )
      return;

    const transient = !!error && isTransient(error);
    const realtimeHealthy = mode === "realtime" && !transient;
    // Stay silent during initial Realtime handshake unless we hit a transient error.
    if (mode === "connecting" && !transient) return;

    const delay = transient
      ? Math.min(30_000, 1000 * 2 ** Math.min(failuresRef.current, 5))
      : realtimeHealthy
        ? SAFETY_SYNC_MS
        : privateBoard
          ? WAITING_MS
          : FALLBACK_POLL_MS;

    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (timer) clearTimeout(timer);
      if (document.visibilityState === "visible") {
        timer = setTimeout(() => {
          void syncBoard();
        }, delay);
      }
    }

    function visibilityChanged() {
      if (timer) clearTimeout(timer);
      if (document.visibilityState === "visible") {
        controllerRef.current?.retryNow();
        void syncBoard();
      }
    }

    schedule();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [mode, settleTick, privateBoard, retryable, error, syncBoard]);

  const refresh = useCallback(() => {
    controllerRef.current?.retryNow();
    return syncBoard(true);
  }, [syncBoard]);

  const mutation = useMutation(() => syncBoard(true));

  const transientError = !!error && isTransient(error);
  const stale = transientError && !!board;
  const standings = board && (
    <>
      {stale && (
        <p role="status" className={`notice ${styles.stale}`}>
          Could not refresh. Showing the last received standings while retrying.
        </p>
      )}
      {board.entries.length === 0 ? (
        <p>No ranked teams yet.</p>
      ) : (
        <Standings entries={board.entries} reveal={!initial} />
      )}
    </>
  );

  if (!admin)
    return (
      <Screen board={board} stale={stale} onPress={() => void refresh()}>
        {standings ?? (
          <div className={styles.message}>
            {privateBoard ? (
              <>
                <p>Leaderboard not available.</p>
                <p>It&apos;ll open right here once it&apos;s published.</p>
              </>
            ) : (
              <FetchState loading={!error} error={error} onRetry={refresh}>
                {null}
              </FetchState>
            )}
          </div>
        )}
      </Screen>
    );

  return (
    <FetchState
      loading={loading && !board && !error}
      error={stale ? null : error}
      onRetry={refresh}
    >
      {board && (
        <>
          <section>
            <h2>Visibility: {board.public ? "Public" : "Private"}</h2>
            <button
              type="button"
              disabled={mutation.pending || stale || loading}
              onClick={async () => {
                if (
                  await confirm(
                    board.public
                      ? "Hide the public leaderboard?"
                      : "Publish the leaderboard?",
                  )
                )
                  void mutation.run(() =>
                    clubWarsApi.admin.leaderboard.setVisibility({
                      public: !board.public,
                    }),
                  );
              }}
            >
              {board.public ? "Hide leaderboard" : "Publish leaderboard"}
            </button>
            <Feedback {...mutation} />
          </section>
          <section className={theme}>
            <p>{updatedLabel(board.updatedAt)}</p>
            {standings}
          </section>
        </>
      )}
    </FetchState>
  );
}
