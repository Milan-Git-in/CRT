"use client";

import React, { useCallback, useEffect, useState } from "react";
import { monitoringClient } from "@/services/monitoring-client";
import { reviewsClient, type ReviewRequestItem } from "@/services/reviews-client";
import { fmtDateTimeFull } from "@/services/format";
import ReviewRequestDialog from "./ReviewRequestDialog";
import type { Alert } from "@/domain/types";

function fmtDuration(ms?: number): string {
  if (ms === undefined) return "—";
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/**
 * Hold-time exceedances for INITIATOR/ADMIN on the home dashboard: each
 * EXCEEDED clock can be sent to a chosen QA/HOD reviewer, and the card also
 * shows this user's own review requests and their outcomes.
 */
export default function ExceededClocksCard() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [myReviews, setMyReviews] = useState<ReviewRequestItem[]>([]);
  const [dialog, setDialog] = useState<{ trayId: string; clockKey: string; hint: string } | null>(null);

  const refresh = useCallback(async () => {
    const [alertsRes, reviewsRes] = await Promise.all([
      monitoringClient.getAlerts(),
      reviewsClient.listReviews({ scope: "requested" }),
    ]);
    if (alertsRes.ok && alertsRes.data) {
      setAlerts((alertsRes.data.alerts ?? []).filter((a) => a.level === "EXCEEDED"));
    }
    if (reviewsRes.ok && reviewsRes.data) setMyReviews(reviewsRes.data.items);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const pendingReviews = myReviews.filter((r) => r.status === "PENDING");
  const decidedReviews = myReviews.filter((r) => r.status !== "PENDING").slice(0, 5);

  return (
    <section className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px] text-error">crisis_alert</span>
          <div>
            <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Exceeded Hold Clocks</h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Trays past their hold limit — send to QA/HOD for deviation review
            </p>
          </div>
        </div>
        <span className="rounded-full bg-error-container px-2.5 py-0.5 font-label-sm text-label-sm font-bold text-on-error-container">
          {alerts.length} Exceeded
        </span>
      </header>

      <div className="flex flex-col divide-y divide-outline-variant/60">
        {alerts.length === 0 && (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[18px] text-secondary">check_circle</span>
            No hold clocks currently exceed their limit.
          </p>
        )}
        {alerts.map((alert) => {
          const alreadyPending = pendingReviews.some((r) => r.clockKey === alert.id);
          return (
            <div key={alert.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="font-body-sm text-body-sm font-semibold text-on-surface">
                  {alert.ruleName ?? alert.ruleId}
                  <span className="ml-2 font-caption text-caption font-normal text-on-surface-variant">
                    {alert.trayId ? `Tray ${alert.trayId}` : alert.binderId}
                  </span>
                </span>
                <span className="font-caption text-caption text-on-surface-variant">
                  {fmtDuration(alert.elapsedMs)} elapsed / {fmtDuration(alert.limitMs)} limit
                  {alert.percent !== undefined ? ` · ${Math.round(alert.percent)}%` : ""}
                  {" · raised "}
                  {fmtDateTimeFull(new Date(alert.raisedAt))}
                </span>
              </div>
              <button
                type="button"
                disabled={alreadyPending || !alert.trayId}
                onClick={() =>
                  setDialog({
                    trayId: alert.trayId ?? "",
                    clockKey: alert.id,
                    hint: `Hold clock ${alert.ruleName ?? alert.ruleId} is EXCEEDED (${Math.round(alert.percent ?? 0)}% of limit) — describe the deviation for the reviewer.`,
                  })
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-error px-3 font-label-sm text-label-sm font-bold text-on-error hover:opacity-90 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px]">rate_review</span>
                {alreadyPending ? "Review Pending" : "Request Review"}
              </button>
            </div>
          );
        })}

        {myReviews.length > 0 && (
          <div className="px-4 py-3">
            <p className="mb-2 font-caption text-caption uppercase tracking-wider text-on-surface-variant font-semibold">
              Your review requests
            </p>
            <div className="flex flex-col gap-1.5">
              {[...pendingReviews, ...decidedReviews].map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-container-low px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 font-label-sm text-[10px] font-bold uppercase ${
                      r.status === "PENDING"
                        ? "bg-[#FEF3C7] text-[#78350F]"
                        : r.status === "APPROVED"
                          ? "bg-[#DCFCE7] text-[#14532D]"
                          : "bg-error-container text-on-error-container"
                    }`}
                  >
                    {r.status}
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface">{r.subjectLabel}</span>
                  <span className="font-caption text-caption text-on-surface-variant">
                    → {r.reviewerName} · {fmtDateTimeFull(new Date(r.decidedAt ?? r.createdAt))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {dialog && (
        <ReviewRequestDialog
          open
          kind="HOLD_TIME"
          trayId={dialog.trayId}
          clockKey={dialog.clockKey}
          subjectHint={dialog.hint}
          onClose={() => setDialog(null)}
          onCreated={() => void refresh()}
        />
      )}
    </section>
  );
}
