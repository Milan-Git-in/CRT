"use client";

import React, { useState } from "react";
import Link from "next/link";

export default function ForgotPasswordPage() {
  const [userId, setUserId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId.trim() }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        setError(body?.error?.message || "Request failed.");
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-gutter font-body-md text-on-surface">
      <main className="w-full max-w-md bg-surface-container-lowest rounded-xl border border-outline-variant/40 shadow-sm p-space-xl">
        <h1 className="font-headline-md text-headline-md mb-space-sm">Reset password</h1>
        {sent ? (
          <>
            <p className="text-on-surface-variant mb-space-md">
              If that account exists and has a verified work email, a reset link is on its way.
              The link expires in 30 minutes.
            </p>
            <Link href="/login" className="text-primary font-medium">Back to sign in</Link>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-space-md">
            <p className="text-on-surface-variant">
              Enter your user ID. If the account has a verified work email, we will send a reset link.
            </p>
            <label className="flex flex-col gap-1">
              <span className="font-label-sm text-label-sm text-on-surface-variant">User ID</span>
              <input
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                required
                autoComplete="username"
                className="min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
              />
            </label>
            {error && <p className="text-error">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
            >
              {submitting ? "Sending…" : "Send reset link"}
            </button>
            <Link href="/login" className="text-primary font-medium text-center">Back to sign in</Link>
          </form>
        )}
      </main>
    </div>
  );
}
