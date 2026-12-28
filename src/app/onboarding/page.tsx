"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/services/session";
import { createIdempotencyKey, getCsrfCookie } from "@/services/auth-client";

async function authedJson(path: string, method: string, body?: unknown) {
  const csrf = getCsrfCookie();
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(method === "POST" ? { "Idempotency-Key": createIdempotencyKey() } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok && json.ok !== false, status: res.status, data: json.data, error: json.error };
}

export default function OnboardingPage() {
  const router = useRouter();
  const { currentUser, ready, refreshSession } = useSession();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (ready && currentUser?.onboardingCompletedAt) router.replace("/");
  }, [ready, currentUser, router]);

  if (!ready || !currentUser) {
    return <div className="min-h-screen bg-surface" />;
  }

  const emailVerified = Boolean(currentUser.emailVerifiedAt);
  const phoneVerified = Boolean(currentUser.phoneVerifiedAt);

  const sendEmailVerification = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    const res = await authedJson("/api/onboarding/email", "POST", { email: email.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not send verification email.");
      return;
    }
    setMessage(`Verification link sent to ${email.trim()}. Open it and click Verify, then press "I've verified" below.`);
    await refreshSession();
  };

  const resendEmailVerification = async () => {
    setBusy(true);
    setError("");
    const res = await authedJson("/api/onboarding/email", "POST", { email: currentUser?.email });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not resend verification email.");
      return;
    }
    setMessage("Verification link re-sent. Check your inbox.");
  };

  const sendPhoneVerification = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    const res = await authedJson("/api/profile", "PATCH", { phone: phone.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not send phone confirmation.");
      return;
    }
    setMessage(`Confirmation sent to ${currentUser?.email}. Open the link, confirm the phone number shown, then press "I've verified" below.`);
    await refreshSession();
  };

  const finish = async () => {
    await refreshSession();
    router.push("/");
  };

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-gutter font-body-md text-on-surface">
      <main className="w-full max-w-lg bg-surface-container-lowest rounded-xl border border-outline-variant/40 shadow-sm p-space-xl flex flex-col gap-space-lg">
        <div>
          <h1 className="font-headline-md text-headline-md">Welcome, {currentUser.fullName}</h1>
          <p className="text-on-surface-variant mt-1">
            One-time setup: verify your work email{phoneVerified ? "" : " and optionally bind a phone number"}.
          </p>
        </div>

        <section className="flex flex-col gap-space-sm rounded-lg border border-outline-variant/40 p-space-md">
          <h2 className="font-label-md text-label-md flex items-center gap-2">
            <span className={`material-symbols-outlined text-[18px] ${emailVerified ? "text-secondary" : "text-outline"}`}>
              {emailVerified ? "check_circle" : "radio_button_unchecked"}
            </span>
            Work email
          </h2>
          {!emailVerified ? (
            <>
              {!currentUser.email ? (
                <div className="flex flex-col gap-space-sm">
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
                  />
                  <button
                    type="button"
                    onClick={sendEmailVerification}
                    disabled={busy || !email.includes("@")}
                    className="min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
                  >
                    {busy ? "Sending…" : "Send verification link"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={resendEmailVerification}
                  disabled={busy}
                  className="min-h-[44px] rounded-lg border border-outline-variant/60 font-medium disabled:opacity-60"
                >
                  {busy ? "Sending…" : `Resend link to ${currentUser.email}`}
                </button>
              )}
              <button
                type="button"
                onClick={refreshSession}
                className="min-h-[44px] rounded-lg border border-primary text-primary font-medium"
              >
                I've verified — refresh
              </button>
            </>
          ) : (
            <p className="text-secondary font-medium">{currentUser.email} — verified</p>
          )}
        </section>

        {emailVerified && (
          <section className="flex flex-col gap-space-sm rounded-lg border border-outline-variant/40 p-space-md">
            <h2 className="font-label-md text-label-md flex items-center gap-2">
              <span className={`material-symbols-outlined text-[18px] ${phoneVerified ? "text-secondary" : "text-outline"}`}>
                {phoneVerified ? "check_circle" : "radio_button_unchecked"}
              </span>
              Phone number <span className="text-on-surface-variant font-normal">(optional)</span>
            </h2>
            {!phoneVerified ? (
              <>
                {!currentUser.phone ? (
                  <div className="flex flex-col gap-space-sm">
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 …"
                      className="min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
                    />
                    <button
                      type="button"
                      onClick={sendPhoneVerification}
                      disabled={busy || phone.trim().length < 5}
                      className="min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
                    >
                      {busy ? "Sending…" : "Send confirmation to my email"}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={sendPhoneVerification}
                    disabled={busy}
                    className="min-h-[44px] rounded-lg border border-outline-variant/60 font-medium disabled:opacity-60"
                  >
                    {busy ? "Sending…" : `Resend confirmation for ${currentUser.phone}`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={refreshSession}
                  className="min-h-[44px] rounded-lg border border-primary text-primary font-medium"
                >
                  I've verified — refresh
                </button>
              </>
            ) : (
              <p className="text-secondary font-medium">{currentUser.phone} — verified</p>
            )}
          </section>
        )}

        {message && <p className="text-secondary">{message}</p>}
        {error && <p className="text-error">{error}</p>}

        <div className="flex gap-space-sm">
          <button
            type="button"
            onClick={finish}
            disabled={!emailVerified}
            className="flex-1 min-h-[44px] rounded-lg bg-primary text-on-primary font-medium disabled:opacity-50"
          >
            Continue to app
          </button>
          <button
            type="button"
            onClick={async () => { await refreshSession(); }}
            className="min-h-[44px] px-space-md rounded-lg border border-outline-variant/60 font-medium"
          >
            Refresh
          </button>
        </div>
        {!emailVerified && (
          <p className="text-on-surface-variant text-xs">
            Email verification is required to finish setup. Phone binding is optional and can be done later from your profile.
          </p>
        )}
      </main>
    </div>
  );
}
