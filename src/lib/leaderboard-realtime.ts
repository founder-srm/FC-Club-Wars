import {
  createRealtimeClient,
  type LiveQueryState,
  type MaterializedLiveQuerySubscription,
  type RealtimeClient,
  type RealtimeClientOptions,
  type SealedLiveQuery,
} from "@neon/realtime/client";
import type { LeaderboardLiveConfig } from "@/contracts/models";
import { ClientApiError } from "./api-client";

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

export type LeaderboardTransportMode =
  | "connecting"
  | "realtime"
  | "fallback"
  | "disabled"
  | "offline"
  | "auth_error";

export type SignalReason = "change" | "reconnect" | "online";

export type LeaderboardLiveControllerOptions = {
  /** Whether SSR/caller already holds standings data for the initial snapshot. */
  hasInitialData: boolean;
  /** Fetches a fresh sealed signal query from the server Route Handler. */
  fetchLive: (options?: {
    signal?: AbortSignal;
  }) => Promise<LeaderboardLiveConfig>;
  /** Called when the signal changes or after reconnecting/coming back online. */
  onSignal: (reason: SignalReason) => void;
  /** Called whenever transport mode changes (realtime vs fallback vs offline). */
  onModeChange: (mode: LeaderboardTransportMode) => void;
  /** Called when the admin sealing endpoint rejects credentials (401/403). */
  onAuthError?: (error: Error) => void;
  /** Override for testing or custom transports (e.g., Node/mock WebSocket). */
  createClient?: (options: RealtimeClientOptions) => RealtimeClient;
  /** Injectable timing/randomness for deterministic testing. */
  connectGraceMs?: number;
  staleGraceMs?: number;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
  random?: () => number;
  /** Injectable online check and event target for testing. */
  isOnline?: () => boolean;
  eventTarget?: Pick<Window, "addEventListener" | "removeEventListener">;
};

export const DEFAULT_CONNECT_GRACE_MS = 4_000;
export const DEFAULT_STALE_GRACE_MS = 5_000;
export const DEFAULT_BASE_RECONNECT_MS = 2_000;
export const DEFAULT_MAX_RECONNECT_MS = 30_000;

function serializeValue(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined) return "";
  return String(value);
}

/** Stable string fingerprint of a signal row used to suppress no-op refreshes. */
export function signalSignature(
  rows: readonly LeaderboardSignalRow[] | undefined,
): string | null {
  if (!rows || rows.length === 0) return null;
  const row = rows[0];
  return [
    row.id,
    row.is_public ? "1" : "0",
    serializeValue(row.settings_at),
    serializeValue(row.teams_at),
    serializeValue(row.teams_count),
    serializeValue(row.rounds_at),
    serializeValue(row.rounds_count),
    serializeValue(row.evaluations_at),
    serializeValue(row.evaluations_count),
  ].join("|");
}

function isAuthFailure(error: unknown): error is ClientApiError {
  return (
    error instanceof ClientApiError &&
    (error.status === 401 || error.status === 403)
  );
}

class ControlStopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ControlStopError";
  }
}

/**
 * Manages a single Neon Realtime signal subscription per viewer with automatic
 * failover to conditional HTTP polling, reconnect resync, offline handling,
 * and strict generation-guarded cleanup to prevent duplicate subscriptions.
 */
export class LeaderboardLiveController {
  private readonly options: LeaderboardLiveControllerOptions;
  private readonly createClient: (
    options: RealtimeClientOptions,
  ) => RealtimeClient;
  private readonly connectGraceMs: number;
  private readonly staleGraceMs: number;
  private readonly baseReconnectMs: number;
  private readonly maxReconnectMs: number;
  private readonly random: () => number;
  private readonly isOnline: () => boolean;
  private readonly eventTarget:
    | Pick<Window, "addEventListener" | "removeEventListener">
    | undefined;

  private started = false;
  private disposed = false;
  private generation = 0;
  private mode: LeaderboardTransportMode = "connecting";
  private failureCount = 0;
  private hasEverBeenLive = false;
  private needsReconnectSync = false;
  private lastSignature: string | null = null;
  private sawInitialSnapshot = false;

  private client: RealtimeClient | null = null;
  private clientUrl: string | null = null;
  private subscription: MaterializedLiveQuerySubscription<LeaderboardSignalRow> | null =
    null;
  private stopAutoRenew: (() => void) | null = null;
  private unsubscribeListeners: (() => void)[] = [];
  private sealAbort: AbortController | null = null;

  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private connectGraceTimer: ReturnType<typeof setTimeout> | undefined;
  private staleGraceTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly handleOffline = () => {
    if (this.disposed || this.mode === "disabled" || this.mode === "auth_error")
      return;
    this.generation += 1;
    this.clearTimers();
    this.teardownConnection(true);
    this.needsReconnectSync = true;
    this.setMode("offline");
  };

  private readonly handleOnline = () => {
    if (this.disposed || this.mode === "disabled" || this.mode === "auth_error")
      return;
    this.failureCount = 0;
    this.needsReconnectSync = true;
    this.options.onSignal("online");
    if (this.mode !== "realtime") {
      void this.connect();
    }
  };

  constructor(options: LeaderboardLiveControllerOptions) {
    this.options = options;
    this.createClient = options.createClient ?? createRealtimeClient;
    this.connectGraceMs = options.connectGraceMs ?? DEFAULT_CONNECT_GRACE_MS;
    this.staleGraceMs = options.staleGraceMs ?? DEFAULT_STALE_GRACE_MS;
    this.baseReconnectMs =
      options.baseReconnectMs ?? DEFAULT_BASE_RECONNECT_MS;
    this.maxReconnectMs = options.maxReconnectMs ?? DEFAULT_MAX_RECONNECT_MS;
    this.random = options.random ?? Math.random;
    this.isOnline =
      options.isOnline ??
      (() =>
        typeof navigator === "undefined" ? true : navigator.onLine !== false);
    this.eventTarget =
      options.eventTarget ?? (typeof window !== "undefined" ? window : undefined);
  }

  getMode(): LeaderboardTransportMode {
    return this.mode;
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.eventTarget?.addEventListener("offline", this.handleOffline);
    this.eventTarget?.addEventListener("online", this.handleOnline);
    if (!this.isOnline()) {
      this.needsReconnectSync = true;
      this.setMode("offline");
      return;
    }
    void this.connect();
  }

  /** Trigger a reconnect attempt immediately if currently in polling fallback. */
  retryNow(): void {
    if (
      this.disposed ||
      !this.started ||
      this.mode === "disabled" ||
      this.mode === "auth_error" ||
      this.mode === "realtime" ||
      this.mode === "connecting"
    )
      return;
    if (!this.isOnline()) {
      this.setMode("offline");
      return;
    }
    this.failureCount = 0;
    this.clearReconnectTimer();
    void this.connect();
  }

  stop(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.clearTimers();
    this.eventTarget?.removeEventListener("offline", this.handleOffline);
    this.eventTarget?.removeEventListener("online", this.handleOnline);
    this.teardownConnection(true);
  }

  private setMode(next: LeaderboardTransportMode): void {
    if (this.mode === next) return;
    this.mode = next;
    this.options.onModeChange(next);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private clearGraceTimers(): void {
    if (this.connectGraceTimer) {
      clearTimeout(this.connectGraceTimer);
      this.connectGraceTimer = undefined;
    }
    if (this.staleGraceTimer) {
      clearTimeout(this.staleGraceTimer);
      this.staleGraceTimer = undefined;
    }
  }

  private clearTimers(): void {
    this.clearReconnectTimer();
    this.clearGraceTimers();
  }

  private teardownConnection(closeClient: boolean): void {
    this.sealAbort?.abort();
    this.sealAbort = null;

    for (const remove of this.unsubscribeListeners.splice(0)) {
      remove();
    }
    if (this.stopAutoRenew) {
      this.stopAutoRenew();
      this.stopAutoRenew = null;
    }
    if (this.subscription) {
      this.subscription.unsubscribe();
      this.subscription = null;
    }
    if (closeClient && this.client) {
      this.client.close();
      this.client = null;
      this.clientUrl = null;
    }
  }

  private disablePermanently(): void {
    this.generation += 1;
    this.clearTimers();
    this.teardownConnection(true);
    this.setMode("disabled");
  }

  private stopForAuthError(error: Error): void {
    this.generation += 1;
    this.clearTimers();
    this.teardownConnection(true);
    this.setMode("auth_error");
    this.options.onAuthError?.(error);
  }

  private scheduleReconnect(): void {
    if (
      this.disposed ||
      this.mode === "disabled" ||
      this.mode === "auth_error" ||
      this.mode === "offline"
    )
      return;
    this.clearReconnectTimer();
    const attempt = Math.min(this.failureCount, 6);
    const rawDelay = Math.min(
      this.maxReconnectMs,
      this.baseReconnectMs * 2 ** attempt,
    );
    // Jitter avoids thundering herds when many spectators reconnect together.
    const jitter = 0.75 + this.random() * 0.5;
    const delay = Math.round(rawDelay * jitter);
    this.failureCount += 1;
    const gen = this.generation;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.disposed || gen !== this.generation) return;
      if (!this.isOnline()) {
        this.setMode("offline");
        return;
      }
      void this.connect();
    }, delay);
  }

  private async connect(): Promise<void> {
    if (
      this.disposed ||
      this.mode === "disabled" ||
      this.mode === "auth_error"
    )
      return;
    if (!this.isOnline()) {
      this.needsReconnectSync = true;
      this.setMode("offline");
      return;
    }

    const gen = ++this.generation;
    this.clearTimers();
    this.teardownConnection(true);
    this.setMode("connecting");

    // If connecting takes too long (e.g., blocked WebSocket or slow proxy),
    // start conditional HTTP polling without aborting the Realtime handshake.
    this.connectGraceTimer = setTimeout(() => {
      this.connectGraceTimer = undefined;
      if (this.disposed || gen !== this.generation) return;
      if (this.mode === "connecting") {
        this.needsReconnectSync = true;
        this.setMode("fallback");
      }
    }, this.connectGraceMs);

    const abort = new AbortController();
    this.sealAbort = abort;
    let config: LeaderboardLiveConfig;
    try {
      config = await this.options.fetchLive({ signal: abort.signal });
    } catch (error) {
      if (this.disposed || gen !== this.generation || abort.signal.aborted)
        return;
      if (isAuthFailure(error)) {
        this.stopForAuthError(error);
        return;
      }
      this.clearGraceTimers();
      this.needsReconnectSync = true;
      this.setMode("fallback");
      this.scheduleReconnect();
      return;
    } finally {
      if (this.sealAbort === abort) this.sealAbort = null;
    }

    if (this.disposed || gen !== this.generation) return;
    if (!config.enabled) {
      this.disablePermanently();
      return;
    }

    let client: RealtimeClient;
    try {
      client = this.createClient({ url: config.url, logLevel: "silent" });
    } catch {
      this.clearGraceTimers();
      this.needsReconnectSync = true;
      this.setMode("fallback");
      this.scheduleReconnect();
      return;
    }

    this.client = client;
    this.clientUrl = config.url;

    const renew = async (): Promise<SealedLiveQuery<LeaderboardSignalRow>> => {
      if (this.disposed || gen !== this.generation) {
        throw new ControlStopError("Subscription superseded.");
      }
      let next: LeaderboardLiveConfig;
      try {
        next = await this.options.fetchLive();
      } catch (error) {
        if (this.disposed || gen !== this.generation) {
          throw new ControlStopError("Subscription superseded.");
        }
        if (isAuthFailure(error)) {
          this.stopForAuthError(error);
          throw new ControlStopError("Authentication expired.");
        }
        throw error;
      }
      if (this.disposed || gen !== this.generation) {
        throw new ControlStopError("Subscription superseded.");
      }
      if (!next.enabled) {
        this.disablePermanently();
        throw new ControlStopError("Realtime disabled.");
      }
      if (this.clientUrl && next.url !== this.clientUrl) {
        // Endpoint rotated: rebuild the client on a clean reconnect cycle.
        this.teardownConnection(true);
        this.needsReconnectSync = true;
        this.setMode("fallback");
        this.scheduleReconnect();
        throw new ControlStopError("Realtime endpoint changed.");
      }
      return next.sealed;
    };

    const subscription = client.subscribe<LeaderboardSignalRow>(config.sealed, {
      sealer: { seal: renew },
    });
    this.subscription = subscription;

    const handleLifecycle = (state: LiveQueryState) => {
      if (this.disposed || gen !== this.generation) return;
      if (state.status === "live") {
        this.clearGraceTimers();
        this.clearReconnectTimer();
        this.failureCount = 0;
        const shouldResync =
          this.needsReconnectSync ||
          this.hasEverBeenLive ||
          this.options.hasInitialData;
        this.hasEverBeenLive = true;
        this.needsReconnectSync = false;
        this.setMode("realtime");
        if (shouldResync) {
          this.options.onSignal("reconnect");
        }
        return;
      }

      if (state.status === "stale") {
        this.needsReconnectSync = true;
        if (!this.staleGraceTimer) {
          this.staleGraceTimer = setTimeout(() => {
            this.staleGraceTimer = undefined;
            if (this.disposed || gen !== this.generation) return;
            if (this.mode !== "realtime") return;
            this.setMode("fallback");
          }, this.staleGraceMs);
        }
        return;
      }

      if (state.status === "connecting") {
        if (this.hasEverBeenLive) {
          this.needsReconnectSync = true;
          if (!this.connectGraceTimer && this.mode === "realtime") {
            this.connectGraceTimer = setTimeout(() => {
              this.connectGraceTimer = undefined;
              if (this.disposed || gen !== this.generation) return;
              this.setMode("fallback");
            }, this.connectGraceMs);
          }
        }
        return;
      }

      if (state.status === "error") {
        this.clearGraceTimers();
        this.teardownConnection(true);
        this.needsReconnectSync = true;
        this.setMode("fallback");
        this.scheduleReconnect();
      }
    };

    this.unsubscribeListeners.push(
      subscription.onStateChange(handleLifecycle),
      subscription.onChange((snapshot) => {
        if (this.disposed || gen !== this.generation) return;
        if (snapshot.status !== "live") return;
        const signature = signalSignature(snapshot.data);
        if (signature === null) return;

        if (!this.sawInitialSnapshot) {
          this.sawInitialSnapshot = true;
          this.lastSignature = signature;
          if (!this.options.hasInitialData) {
            this.options.onSignal("change");
          }
          return;
        }

        if (signature !== this.lastSignature) {
          this.lastSignature = signature;
          this.options.onSignal("change");
        }
      }),
    );

    this.stopAutoRenew = subscription.autoRenew();
  }
}
