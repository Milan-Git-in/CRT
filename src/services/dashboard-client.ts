import type { ApiResponse, Role } from "@/domain/types";
import { apiRequest } from "./http-client";

export type DashboardSummary = {
  generatedAt: string;
  totals: {
    batches: number;
    trays: number;
    traysInColdRooms: number;
    movementsToday: number;
  };
  movementMixToday: { type: string; count: number }[];
  hourlyMovements: { hour: string; count: number }[];
  rooms: { key: string; label: string; count: number; level: "OK" | "WARNING" | "EXCEEDED" }[];
  stageHealth: Record<string, "OK" | "WARNING" | "EXCEEDED">;
  holdClockBuckets: Record<
    "daily" | "weekly" | "monthly" | "tillDate",
    { OK: number; WARNING: number; EXCEEDED: number; total: number }
  >;
  recentEvents: {
    id: string;
    type: string;
    remarks: string;
    at: string;
    by: string;
    actorName: string;
    trayId: string | null;
    transition: string;
    locationName: string;
    productName: string;
    lotNo: string;
    batchNo: string;
  }[];
};

export const dashboardClient = {
  /**
   * `role` is the caller's active role — the server validates it against the
   * session and scopes the event feed accordingly (own / admins / everyone).
   * `actor` optionally narrows the feed to one user within that scope.
   */
  getSummary(scope?: { role?: Role; actor?: string }): Promise<ApiResponse<DashboardSummary>> {
    const params = new URLSearchParams();
    if (scope?.role) params.set("role", scope.role);
    if (scope?.actor) params.set("actor", scope.actor);
    const qs = params.toString();
    return apiRequest<DashboardSummary>(`/api/dashboard/summary${qs ? `?${qs}` : ""}`, undefined, "DASHBOARD_FAILED");
  },
};
