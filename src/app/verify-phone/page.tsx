"use client";

import { ToastFeedback, useToastFeedback } from "@/components/ui/Toast";
import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

function VerifyPhoneInner() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [state, setState] = useState<"loading" | "ready" | "working" | "done" | "error">("loading");
  const [userId, setUserId] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [action, setAction] = useState<"LINK" | "REMOVE">("LINK");
  const [error, setError] = useToastFeedback<string>("", "error");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/onboarding/verify-phone?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok || !body.ok) {
          setError(body?.error?.message || "This verification link is invalid or has expired.");
          setState("error");
          return;
        }
        setUserId(body.data?.userId ?? null);
        setPhone(body.data?.phone ?? null);
        setAction(body.data?.action === "REMOVE" ? "REMOVE" : "LINK");
        setState("ready");
      } catch {
        if (!cancelled) {
          setError("Could not reach the server.");
          setState("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const confirm = async () => {
    setState("working");
    setError("");
    try {
      const res = await fetch("/api/onboarding/verify-phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        setError(body?.error?.message || "Verification failed.");
        setState("ready");
        return;
      }
      setState("done");
    } catch {
      setError("Could not reach the server.");
      setState("ready");
    }
  };

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-gutter font-body-md text-on-surface">
      <main className="w-full max-w-md bg-surface-container-lowest rounded-xl border border-outline-variant/40 shadow-sm p-space-xl">
        <h1 className="font-headline-md text-headline-md mb-space-sm">{action === "REMOVE" ? "Confirm phone removal" : "Confirm phone number"}</h1>
        {state === "loading" && <p className="text-on-surface-variant">Checking your link…</p>}
        {state === "error" && (
          <>

            <Link href="/login" className="text-primary font-medium">Back to sign in</Link>
          </>
        )}
        {(state === "ready" || state === "working") && (
          <>
            <p className="text-on-surface-variant mb-space-md">
              {action === "REMOVE" ? "Remove" : "Confirm"} the phone number <span className="font-semibold text-on-surface">{phone}</span> {action === "REMOVE" ? "from" : "for"} account{" "}
              <span className="font-semibold text-on-surface">{userId}</span>.
            </p>

            <button
              type="button"
              onClick={confirm}
              disabled={state === "working"}
              className="w-full min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
            >
              {state === "working" ? "Confirming…" : action === "REMOVE" ? "Remove phone number" : "Confirm phone number"}
            </button>
          </>
        )}
        {state === "done" && (
          <>
            <ToastFeedback type="success" message={action === "REMOVE" ? "Phone number removed successfully." : "Phone number verified successfully."} />
            <Link href="/profile" className="text-primary font-medium">Go to my profile</Link>
          </>
        )}
      </main>
    </div>
  );
}

export default function VerifyPhonePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface" />}>
      <VerifyPhoneInner />
    </Suspense>
  );
}
