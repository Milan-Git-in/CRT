"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

function ResetPasswordInner() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [state, setState] = useState<"loading" | "ready" | "working" | "done" | "error">("loading");
  const [userId, setUserId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok || !body.ok) {
          setError(body?.error?.message || "This reset link is invalid or has expired.");
          setState("error");
          return;
        }
        setUserId(body.data?.userId ?? null);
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

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setState("working");
    setError("");
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        setError(body?.error?.message || "Reset failed.");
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
        <h1 className="font-headline-md text-headline-md mb-space-sm">Choose a new password</h1>
        {state === "loading" && <p className="text-on-surface-variant">Checking your link…</p>}
        {state === "error" && (
          <>
            <p className="text-error mb-space-md">{error}</p>
            <Link href="/forgot-password" className="text-primary font-medium">Request a new link</Link>
          </>
        )}
        {state === "done" && (
          <>
            <p className="text-secondary font-medium mb-space-md">Password updated. All other sessions were signed out.</p>
            <Link href="/login" className="text-primary font-medium">Back to sign in</Link>
          </>
        )}
        {(state === "ready" || state === "working") && (
          <form onSubmit={submit} className="flex flex-col gap-space-md">
            <p className="text-on-surface-variant">
              Setting a new password for <span className="font-semibold text-on-surface">{userId}</span>.
            </p>
            <label className="flex flex-col gap-1">
              <span className="font-label-sm text-label-sm text-on-surface-variant">New password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="new-password"
                className="min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label-sm text-label-sm text-on-surface-variant">Confirm password</span>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                autoComplete="new-password"
                className="min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
              />
            </label>
            {error && <p className="text-error">{error}</p>}
            <button
              type="submit"
              disabled={state === "working"}
              className="min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
            >
              {state === "working" ? "Updating…" : "Update password"}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface" />}>
      <ResetPasswordInner />
    </Suspense>
  );
}
