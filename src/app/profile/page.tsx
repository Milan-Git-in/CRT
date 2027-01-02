"use client";

import { useToastFeedback } from "@/components/ui/Toast";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { createIdempotencyKey, getCsrfCookie } from "@/services/auth-client";
import { fmtDateTime } from "@/services/format";

type Profile = {
  userId: string;
  fullName: string;
  email: string | null;
  emailVerifiedAt: string | null;
  phone: string | null;
  phoneVerifiedAt: string | null;
  onboardingCompletedAt: string | null;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  department: { id: string; code: string; name: string } | null;
  groupMemberships: { group: { name: string; role: string } }[];
};

async function authedJson(path: string, method: string, body?: unknown) {
  try {
    const csrf = getCsrfCookie();
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        ...(method !== "GET" ? { "Idempotency-Key": createIdempotencyKey() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok && json.ok !== false, status: res.status, data: json.data, error: json.error };
  } catch {
    return { ok: false, status: 0, data: undefined, error: { message: "Could not reach the server. Please try again." } };
  }
}

export default function ProfilePage() {
  const { currentUser, refreshSession } = useSession();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useToastFeedback<string>("", "success");
  const [error, setError] = useToastFeedback<string>("", "error");
  const [loading, setLoading] = useState(true);
  const [pendingPhone, setPendingPhone] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    const res = await authedJson("/api/profile", "GET");
    if (res.ok && res.data) {
      const data = res.data as Profile;
      setProfile(data);
      setEmail(data.email ?? "");
      setPhone(data.phone ?? "");
    } else {
      setError(res.error?.message || "Could not load your profile.");
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveEmail = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    const res = await authedJson("/api/profile", "PATCH", { email: email.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not update email.");
      return;
    }
    setMessage(`Verification link sent to ${email.trim()}. Your email shows as unverified until you click it.`);
    await Promise.all([load(), refreshSession().catch(() => undefined)]);
  };

  const savePhone = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    const res = await authedJson("/api/profile", "PATCH", { phone: phone.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not update phone.");
      return;
    }
    setPendingPhone(res.data?.phonePending ?? phone.trim());
    setMessage(`Confirmation sent to ${profile?.email}. Open the link and confirm the phone number shown.`);
    await load();
  };

  const clearPhone = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    const res = await authedJson("/api/profile", "PATCH", { clearPhone: true });
    setBusy(false);
    if (!res.ok) {
      setError(res.error?.message || "Could not remove phone.");
      return;
    }
    setMessage(`Removal confirmation sent to ${profile?.email}. The number stays linked until you confirm by email.`);
  };

  if (!profile) {
    return (
      <AppLayout>
        <div className="max-w-2xl mx-auto p-space-xl">
          <h1 className="font-headline-md text-headline-md mb-space-md">My profile</h1>
          {loading ? <p role="status">Loading your profile…</p> : (
            <>

              <button type="button" onClick={() => void load()} className="min-h-[44px] mt-3 px-4 rounded-lg bg-primary text-on-primary">Try again</button>
            </>
          )}
        </div>
      </AppLayout>
    );
  }

  const content = (
    <div className="max-w-2xl mx-auto p-space-xl flex flex-col gap-space-lg font-body-md text-on-surface">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-headline-md text-headline-md">My profile</h1>
          <p className="text-on-surface-variant">{profile?.fullName ?? currentUser?.fullName} · {profile?.department?.name}</p>
        </div>
        <Link href={`/users/${encodeURIComponent(currentUser?.userId ?? "")}`} className="text-primary font-medium">
          View shared profile
        </Link>
      </div>

      <section className="rounded-lg border border-outline-variant/40 p-space-md flex flex-col gap-space-sm">
        <h2 className="font-label-md text-label-md">Account</h2>
        <dl className="grid grid-cols-2 gap-space-sm text-body-sm">
          <dt className="text-on-surface-variant">User ID</dt><dd className="font-medium">{profile?.userId}</dd>
          <dt className="text-on-surface-variant">Roles</dt>
          <dd className="font-medium">{profile?.groupMemberships.map((m) => m.group.role).join(", ") || "—"}</dd>
          <dt className="text-on-surface-variant">Groups</dt>
          <dd className="font-medium">{profile?.groupMemberships.map((m) => m.group.name).join(", ") || "—"}</dd>
          <dt className="text-on-surface-variant">Last login</dt><dd>{fmtDateTime(profile.lastLoginAt)}</dd>
          <dt className="text-on-surface-variant">Password changed</dt><dd>{fmtDateTime(profile.passwordChangedAt)}</dd>
        </dl>
        <Link href="/change-password" className="text-primary font-medium">Change password</Link>
      </section>

      <section className="rounded-lg border border-outline-variant/40 p-space-md flex flex-col gap-space-sm">
        <h2 className="font-label-md text-label-md">Work email</h2>
        <div className="flex items-center gap-2 text-body-sm">
          <span className={`material-symbols-outlined text-[18px] ${profile?.emailVerifiedAt ? "text-secondary" : "text-outline"}`}>
            {profile?.emailVerifiedAt ? "check_circle" : "radio_button_unchecked"}
          </span>
          <span>{profile?.email ?? "Not set"}{profile?.emailVerifiedAt ? " — verified" : profile?.email ? " — unverified" : ""}</span>
        </div>
        <label htmlFor="profile-email" className="text-body-sm">Email address</label>
        <div className="flex flex-wrap gap-space-sm">
          <input
            id="profile-email"
            autoComplete="email"
            disabled={busy || loading}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="flex-1 min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
          />
          <button
            type="button"
            onClick={saveEmail}
            disabled={busy || loading || !email.includes("@") || (!!profile.emailVerifiedAt && email.trim().toLowerCase() === profile.email)}
            className="min-h-[44px] px-space-md rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
          >
            {busy ? "…" : "Update & verify"}
          </button>
        </div>
      </section>

      <section className="rounded-lg border border-outline-variant/40 p-space-md flex flex-col gap-space-sm">
        <h2 className="font-label-md text-label-md">Phone number</h2>
        <div className="flex items-center gap-2 text-body-sm">
          <span className={`material-symbols-outlined text-[18px] ${profile?.phoneVerifiedAt ? "text-secondary" : "text-outline"}`}>
            {profile?.phoneVerifiedAt ? "check_circle" : "radio_button_unchecked"}
          </span>
          <span>{profile?.phone ?? "Not set"}{profile?.phoneVerifiedAt ? " — verified" : profile?.phone ? " — unverified" : ""}</span>
        </div>
        <label htmlFor="profile-phone" className="text-body-sm">Phone number with country code</label>
        <div className="flex flex-wrap gap-space-sm">
          <input
            id="profile-phone"
            autoComplete="tel"
            disabled={busy || loading || !profile.emailVerifiedAt}
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 …"
            className="flex-1 min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
          />
          <button
            type="button"
            onClick={savePhone}
            disabled={busy || loading || !profile.emailVerifiedAt || phone.trim().length < 5 || (!!profile.phoneVerifiedAt && phone.trim() === profile.phone)}
            className="min-h-[44px] px-space-md rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
          >
            {busy ? "…" : "Verify via email"}
          </button>
          {profile?.phone && (
            <button
              type="button"
              onClick={clearPhone}
              disabled={busy || loading}
              className="min-h-[44px] px-space-md rounded-lg border border-outline-variant/60 font-medium disabled:opacity-60"
            >
              Request removal
            </button>
          )}
        </div>
        <p className="text-on-surface-variant text-xs">
          Changing the number sends a confirmation link to your verified work email — there is no SMS.
        </p>
        {!profile.emailVerifiedAt && <p className="text-on-surface-variant text-body-sm">Verify your work email above before linking a phone number.</p>}
        {pendingPhone && <p role="status" className="text-on-surface-variant text-body-sm">Awaiting email confirmation for {pendingPhone}. Your linked number changes only after you confirm.</p>}
      </section>



    </div>
  );

  return <AppLayout>{content}</AppLayout>;
}
