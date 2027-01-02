"use client";

import { useToastFeedback } from "@/components/ui/Toast";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { reportsClient, type ReportPerson } from "@/services/reports-client";
import { reviewsClient, type ReviewKind, type ReviewRequestItem } from "@/services/reviews-client";
import { useToast } from "@/components/ui/Toast";

/**
 * Typeahead picker for QA/HOD reviewers — suggestions appear as the user
 * types a name; selection stores the userId.
 */
function ReviewerPicker({
  persons,
  selected,
  onSelect,
}: {
  persons: ReportPerson[];
  selected: ReportPerson | null;
  onSelect: (person: ReportPerson | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return persons.slice(0, 8);
    return persons
      .filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          p.userId.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [persons, query]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => setHighlight(0), [query, open]);

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2">
        <div className="flex flex-col min-w-0">
          <span className="font-body-sm text-body-sm font-semibold text-on-surface truncate">{selected.fullName}</span>
          <span className="font-caption text-caption text-on-surface-variant font-mono">{selected.userId}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelect(null);
            setQuery("");
          }}
          className="min-h-[32px] min-w-[32px] rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface flex items-center justify-center"
          aria-label="Clear reviewer"
        >
          <span className="material-symbols-outlined text-[18px]">close</span>
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={boxRef}>
      <input
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter" && suggestions[highlight]) {
            e.preventDefault();
            onSelect(suggestions[highlight]);
            setOpen(false);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        placeholder="Type a QA or HOD name…"
        aria-label="Reviewer name"
        className="w-full h-11 px-3 text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface border border-outline-variant/60 focus:outline-none focus:ring-2 focus:ring-primary"
      />
      {open && suggestions.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-lowest shadow-lg" role="listbox">
          {suggestions.map((p, i) => (
            <li key={p.userId}>
              <button
                type="button"
                role="option"
                aria-selected={i === highlight}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => {
                  onSelect(p);
                  setOpen(false);
                }}
                className={`w-full flex flex-col px-3 py-2 text-left ${
                  i === highlight ? "bg-primary/10" : "hover:bg-surface-container-low"
                }`}
              >
                <span className="font-body-sm text-body-sm font-semibold text-on-surface">{p.fullName}</span>
                <span className="font-caption text-caption text-on-surface-variant font-mono">{p.userId}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && query.trim() && suggestions.length === 0 && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 shadow-lg">
          <span className="font-caption text-caption text-on-surface-variant">No QA/HOD reviewer matches “{query}”.</span>
        </div>
      )}
    </div>
  );
}

/**
 * Dialog for INITIATOR/ADMIN to send a completed action (delivery dispatch or
 * an exceeded hold clock) to a chosen QA/HOD reviewer.
 */
export default function ReviewRequestDialog({
  open,
  onClose,
  kind,
  deliveryId,
  trayId,
  clockKey,
  subjectHint,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  kind: ReviewKind;
  deliveryId?: string;
  trayId?: string;
  clockKey?: string;
  subjectHint?: string;
  onCreated?: (review: ReviewRequestItem) => void;
}) {
  const { showToast } = useToast();
  const [persons, setPersons] = useState<ReportPerson[]>([]);
  const [personsLoaded, setPersonsLoaded] = useState(false);
  const [reviewer, setReviewer] = useState<ReportPerson | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useToastFeedback<string>("", "error");

  useEffect(() => {
    if (!open || personsLoaded) return;
    let active = true;
    reportsClient
      .getPersons(["QA", "HOD"])
      .then((res) => {
        if (active && res.ok && res.data) setPersons(res.data.persons ?? []);
        if (active) setPersonsLoaded(true);
      })
      .catch(() => {
        if (active) setPersonsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [open, personsLoaded]);

  useEffect(() => {
    if (open) {
      setReviewer(null);
      setRemarks("");
      setError("");
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    if (busy) return;
    if (!reviewer) {
      setError("Select the QA/HOD reviewer who should inspect this.");
      return;
    }
    if (remarks.trim().length < 5) {
      setError("Describe what needs inspection (at least 5 characters).");
      return;
    }
    setBusy(true);
    setError("");
    const res = await reviewsClient.createReview({
      kind,
      ...(deliveryId ? { deliveryId } : {}),
      ...(trayId ? { trayId } : {}),
      ...(clockKey ? { clockKey } : {}),
      reviewerUserId: reviewer.userId,
      remarks: remarks.trim(),
    });
    setBusy(false);
    if (res.ok && res.data) {
      showToast("success", "Review request sent — recorded in the audit chain.");
      onCreated?.(res.data);
      onClose();
    } else {
      setError(res.error?.message || "Failed to send the review request.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-space-md bg-inverse-surface/60 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-surface-container-lowest rounded-2xl shadow-xl overflow-hidden flex flex-col">
        <div className="p-space-lg bg-surface-container-low/80 flex items-start gap-space-md">
          <div className="w-10 h-10 rounded-xl bg-primary-container text-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[24px]">rate_review</span>
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="font-headline-sm text-headline-sm text-on-surface font-bold">
              {kind === "DELIVERY" ? "Request Delivery Review" : "Request Hold-Time Review"}
            </h3>
            <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
              {subjectHint ??
                (kind === "DELIVERY"
                  ? "Send this shipment to a QA/HOD reviewer for post-dispatch inspection."
                  : "Send this exceeded hold clock to a QA/HOD reviewer for deviation review.")}
            </p>
          </div>
          <button
            className="min-h-[44px] min-w-[44px] rounded-lg text-outline hover:text-on-surface flex items-center justify-center"
            onClick={onClose}
            type="button"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div className="p-space-lg flex flex-col gap-space-md">
          <div className="flex flex-col gap-1">
            <label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="reviewer-pick">
              Reviewer (QA / HOD) *
            </label>
            <ReviewerPicker persons={persons} selected={reviewer} onSelect={setReviewer} />
            {!personsLoaded && (
              <span className="font-caption text-caption text-on-surface-variant">Loading reviewers…</span>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-body-sm text-body-sm font-semibold text-on-surface" htmlFor="review-remarks">
              What needs inspection? *
            </label>
            <textarea
              id="review-remarks"
              rows={4}
              maxLength={2000}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={
                kind === "DELIVERY"
                  ? "e.g. Verify shipped quantities against batch records and cold-chain docs before carrier handover."
                  : "e.g. Tray exceeded the 24h hold limit in Visual Inspection — check excursion cause and product disposition."
              }
              className="w-full p-2.5 text-body-sm font-body-sm rounded-lg bg-surface-container-lowest text-on-surface border border-outline-variant/60 focus:outline-none focus:ring-2 focus:ring-primary resize-none"
            />
          </div>

        </div>
        <div className="p-space-md bg-surface-container-low flex items-center justify-end gap-space-sm">
          <button
            className="min-h-[44px] px-space-md rounded-lg bg-surface-container text-on-surface font-body-sm text-body-sm font-semibold hover:bg-surface-variant"
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="min-h-[44px] px-space-lg rounded-lg bg-primary-container hover:bg-primary text-on-primary font-body-sm text-body-sm font-bold flex items-center gap-space-xs disabled:opacity-50"
            disabled={busy || !personsLoaded}
            onClick={() => void submit()}
            type="button"
          >
            <span className="material-symbols-outlined text-[18px]">{busy ? "hourglass_top" : "send"}</span>
            <span>{busy ? "Sending…" : "Send for Review"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
