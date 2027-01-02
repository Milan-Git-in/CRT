"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { reviewsClient, type ReviewRequestItem } from "@/services/reviews-client";
import { fmtDateTimeFull } from "@/services/format";
import { useToast } from "@/components/ui/Toast";

const KIND_META: Record<string, { label: string; icon: string; cls: string }> = {
  HOLD_TIME: {
    label: "Hold-Time Exceedance",
    icon: "hourglass_top",
    cls: "bg-error-container text-on-error-container",
  },
  DELIVERY: {
    label: "Delivery Dispatch",
    icon: "local_shipping",
    cls: "bg-secondary-container text-on-secondary-container",
  },
};

/**
 * Review inbox for QA/HOD on the home dashboard: pending requests assigned to
 * the signed-in reviewer, oldest first, each showing who raised it, what they
 * said needs inspection, and the subject. Decisions are audit-trailed.
 */
export default function ReviewQueue() {
  const { showToast } = useToast();
  const [items, setItems] = useState<ReviewRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectRemarks, setRejectRemarks] = useState("");

  const refresh = useCallback(async () => {
    const res = await reviewsClient.listReviews({ scope: "assigned" });
    setLoading(false);
    if (res.ok && res.data) setItems(res.data.items);
    else showToast("error", res.error?.message || "Could not load review requests.");
  }, [showToast]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const pending = items.filter((i) => i.status === "PENDING");
  const decided = items.filter((i) => i.status !== "PENDING").slice(0, 5);

  const decide = async (item: ReviewRequestItem, decision: "APPROVED" | "REJECTED", remarks?: string) => {
    if (busyId) return;
    if (decision === "REJECTED" && (remarks ?? "").trim().length < 3) {
      showToast("warning", "Remarks of at least 3 characters are required to reject.");
      return;
    }
    setBusyId(item.id);
    const res = await reviewsClient.decideReview(item.id, decision, remarks?.trim() || undefined);
    setBusyId(null);
    if (res.ok) {
      showToast("success", `Review ${decision === "APPROVED" ? "approved" : "rejected"} — recorded in the audit chain.`);
      setRejectFor(null);
      setRejectRemarks("");
      await refresh();
    } else {
      showToast("error", res.error?.message || "Decision failed.");
    }
  };

  return (
    <section className="rounded-lg border border-outline-variant/60 bg-surface-container-lowest shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px] text-secondary">rate_review</span>
          <div>
            <h2 className="font-headline-md text-headline-md font-semibold text-on-surface">Review Queue</h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Requests awaiting your QA/HOD decision · oldest first
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 font-label-sm text-label-sm font-bold ${
            pending.length > 0 ? "bg-error-container text-on-error-container" : "bg-secondary-container text-on-secondary-container"
          }`}
        >
          {pending.length} Pending
        </span>
      </header>

      <div className="flex flex-col divide-y divide-outline-variant/60">
        {loading && <p className="px-4 py-6 text-sm text-on-surface-variant">Loading review queue…</p>}
        {!loading && pending.length === 0 && (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[18px] text-secondary">check_circle</span>
            Nothing awaiting your review.
          </p>
        )}
        {pending.map((item) => {
          const meta = KIND_META[item.kind] ?? KIND_META.DELIVERY;
          const busy = busyId === item.id;
          return (
            <article key={item.id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-label-sm text-[10px] font-bold uppercase ${meta.cls}`}>
                  <span className="material-symbols-outlined text-[12px]">{meta.icon}</span>
                  {meta.label}
                </span>
                <span className="font-label-sm text-label-sm font-semibold text-on-surface">{item.subjectLabel}</span>
                {item.contextLabel && (
                  <span className="font-caption text-caption text-on-surface-variant">{item.contextLabel}</span>
                )}
              </div>
              <div className="flex flex-col gap-0.5">
                <p className="font-body-sm text-body-sm text-on-surface">{item.remarks}</p>
                <p className="font-caption text-caption text-on-surface-variant">
                  Requested by <strong className="text-on-surface">{item.requesterName}</strong>
                  {" · "}
                  {fmtDateTimeFull(new Date(item.createdAt))}
                  {" · "}assigned to {item.reviewerName}
                </p>
              </div>
              {rejectFor === item.id ? (
                <div className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-3">
                  <label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor={`reject-${item.id}`}>
                    Reason for rejection *
                  </label>
                  <textarea
                    id={`reject-${item.id}`}
                    rows={2}
                    maxLength={2000}
                    value={rejectRemarks}
                    onChange={(e) => setRejectRemarks(e.target.value)}
                    className="w-full rounded-lg border border-outline-variant/60 bg-surface-container-lowest p-2 text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRejectFor(null);
                        setRejectRemarks("");
                      }}
                      className="min-h-[36px] rounded-lg px-3 font-label-sm text-label-sm text-on-surface-variant hover:bg-surface-container"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void decide(item, "REJECTED", rejectRemarks)}
                      className="min-h-[36px] rounded-lg bg-error px-3 font-label-sm text-label-sm font-bold text-on-error hover:opacity-90 disabled:opacity-50"
                    >
                      Confirm Rejection
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void decide(item, "APPROVED")}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-primary px-3 font-label-sm text-label-sm font-bold text-on-primary hover:bg-primary-container disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">check_circle</span>
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRejectFor(item.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-outline-variant px-3 font-label-sm text-label-sm font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">cancel</span>
                    Reject
                  </button>
                  {item.deliveryId && (
                    <Link
                      href={`/deliveries`}
                      className="ml-auto inline-flex items-center gap-1 font-label-sm text-label-sm font-semibold text-primary hover:underline"
                    >
                      Open delivery
                      <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                    </Link>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {decided.length > 0 && (
          <div className="px-4 py-3">
            <p className="mb-2 font-caption text-caption uppercase tracking-wider text-on-surface-variant font-semibold">
              Recently decided
            </p>
            <div className="flex flex-col gap-1.5">
              {decided.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-container-low px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 font-label-sm text-[10px] font-bold uppercase ${
                      item.status === "APPROVED"
                        ? "bg-[#DCFCE7] text-[#14532D]"
                        : "bg-error-container text-on-error-container"
                    }`}
                  >
                    {item.status}
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface">{item.subjectLabel}</span>
                  <span className="font-caption text-caption text-on-surface-variant">
                    by {item.requesterName} · {fmtDateTimeFull(new Date(item.decidedAt ?? item.createdAt))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
