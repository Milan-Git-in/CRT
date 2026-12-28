"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppLayout from "@/components/layout/AppLayout";
import { useSession } from "@/services/session";
import { createIdempotencyKey, getCsrfCookie } from "@/services/auth-client";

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
}

export default function ProfilePage() {
  const router = useRouter();
  const { currentUser, refreshSession } = useSession();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    const res = await authedJson("/api/profile", "GET");
    if (res.ok && res.data) {
      const data = res.data as Profile;
      setProfile(data);
      setEmail(data.email ?? "");
      setPhone(data.phone ?? "");
    }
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
    await Promise.all([load(), refreshSession()]);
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
    setPhone("");
    setMessage("Phone number removed.");
    await Promise.all([load(), refreshSession()]);
  };

  const content = (
    <div className="max-w-2xl mx-auto p-space-xl flex flex-col gap-space-lg font-body-md text-on-surface">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-headline-md text-headline-md">My profile</h1>
          <p className="text-on-surface-variant">{profile?.fullName ?? currentUser?.fullName} · {profile?.department?.name}</p>
        </div>
        <Link href={`/users/${encodeURIComponent(currentUser?.userId ?? "")}`} className="text-primary font-medium">
          Public view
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
          <dt className="text-on-surface-variant">Last login</dt><dd>{profile?.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : "—"}</dd>
          <dt className="text-on-surface-variant">Password changed</dt><dd>{profile?.passwordChangedAt ? new Date(profile.passwordChangedAt).toLocaleString() : "—"}</dd>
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
        <div className="flex gap-space-sm">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="flex-1 min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
          />
          <button
            type="button"
            onClick={saveEmail}
            disabled={busy || !email.includes("@")}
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
        <div className="flex gap-space-sm">
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 …"
            className="flex-1 min-h-[44px] rounded-lg border border-outline-variant/60 bg-surface px-3"
          />
          <button
            type="button"
            onClick={savePhone}
            disabled={busy || phone.trim().length < 5}
            className="min-h-[44px] px-space-md rounded-lg bg-primary text-on-primary font-medium disabled:opacity-60"
          >
            {busy ? "…" : "Verify via email"}
          </button>
          {profile?.phone && (
            <button
              type="button"
              onClick={clearPhone}
              disabled={busy}
              className="min-h-[44px] px-space-md rounded-lg border border-outline-variant/60 font-medium disabled:opacity-60"
            >
              Remove
            </button>
          )}
        </div>
        <p className="text-on-surface-variant text-xs">
          Changing the number sends a confirmation link to your verified work email — there is no SMS.
        </p>
      </section>

      {message && <p className="text-secondary">{message}</p>}
      {error && <p className="text-error">{error}</p>}
    </div>
  );

  return <AppLayout>{content}</AppLayout>;
}
