import type {
  LeaderboardLiveInput,
  RegistrationInput,
} from "@/contracts/requests";
import { apiResponses as responses } from "@/contracts/read-contracts";
import { conditionalResult, type ApiRequestOptions } from "../api-client";
import { adminApi } from "./admin";
import { authApi } from "./auth";
import { judgeApi } from "./judge";
import { mutate, query } from "./operations";
import { teamApi } from "./teams";
import { recoveryApi } from "./recovery";
import { adminNotificationApi, notificationApi } from "./notifications";
import { staffApi } from "./staff";
import { auditApi } from "./audit";

const leaderboardPath = "/api/leaderboard";

/** Browser-facing API. All application requests use the same-origin transport. */
export const clubWarsApi = {
  auth: authApi,
  me: () => query("/api/me", responses.me),
  register: (input: RegistrationInput, options?: ApiRequestOptions) =>
    mutate("/api/registration", "POST", responses.registration, input, options),
  team: teamApi,
  admin: { ...adminApi, notifications: adminNotificationApi, staff: staffApi },
  recovery: recoveryApi,
  notifications: notificationApi,
  audit: auditApi,
  judge: judgeApi,
  rounds: { active: () => query("/api/rounds/active", responses.activeRound) },
  leaderboard: {
    standings: () => query(leaderboardPath, responses.board),
    ifChanged: (etag: string, options?: ApiRequestOptions) =>
      conditionalResult(leaderboardPath, responses.board, etag, options),
    live: (input: LeaderboardLiveInput, options?: ApiRequestOptions) =>
      mutate(
        `${leaderboardPath}/live`,
        "POST",
        responses.leaderboardLive,
        input,
        options,
      ),
  },
};

export { ClientApiError } from "../api-client";
export type {
  ApiRequestOptions,
  ApiResult,
  ConditionalApiResult,
} from "../api-client";
export type { ApiQuery, BinaryResource, Pagination } from "./operations";
export type { AttendanceFilter, PaymentFilters, TeamFilters } from "./admin";
export type * from "@/contracts/requests";
export type * from "@/contracts/recovery";
export type * from "@/contracts/notifications";
export type * from "@/contracts/audit";

export type * from "@/contracts/staff";

export type * from "@/contracts/round-completion";
