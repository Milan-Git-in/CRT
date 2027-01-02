"use client";

import { useToastFeedback } from "@/components/ui/Toast";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import AppLayout from "@/components/layout/AppLayout";
import { getCsrfCookie } from "@/services/auth-client";

type PublicProfile = {
  id: string;
  userId: string;
  fullName: string;
  status: string;
  lastLoginAt: string | null;
  department: { id: string; code: string; name: string } | null;
  groups: { name: string; role: string }[];
  email: string | null;
  phone: string | null;
};

export default function UserProfilePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [error, setError] = useToastFeedback<string>("", "error");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const csrf = getCsrfCookie();
        const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
          credentials: "same-origin",
          cache: "no-store",
          headers: csrf ? { "X-CSRF-Token": csrf } : {},
        });
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok || !body.ok) {
          setError(body?.error?.message || "User not found.");
          return;
        }
        setProfile(body.data);
      } catch {
        if (!cancelled) setError("Could not reach the server.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const content = (
    <div className="max-w-2xl mx-auto p-space-xl flex flex-col gap-space-lg font-body-md text-on-surface">
      <div>
        <Link href="/" className="text-primary font-medium text-body-sm">← Back</Link>
        <h1 className="font-headline-md text-headline-md mt-2">{profile?.fullName ?? "User profile"}</h1>
        {profile && (
          <p className="text-on-surface-variant">
            {profile.userId} · {profile.department?.name ?? "—"} · {profile.groups.map((g) => g.role).join(", ") || "—"}
          </p>
        )}
      </div>


      {!profile && !error && <p className="text-on-surface-variant">Loading…</p>}

      {profile && (
        <section className="rounded-lg border border-outline-variant/40 p-space-md">
          <dl className="grid grid-cols-2 gap-space-sm text-body-sm">
            <dt className="text-on-surface-variant">User ID</dt><dd className="font-medium">{profile.userId}</dd>
            <dt className="text-on-surface-variant">Department</dt><dd>{profile.department?.name ?? "—"}</dd>
            <dt className="text-on-surface-variant">Groups</dt>
            <dd>{profile.groups.map((g) => g.name).join(", ") || "—"}</dd>
            <dt className="text-on-surface-variant">Work email</dt>
            <dd>{profile.email ?? <span className="text-on-surface-variant">Not verified</span>}</dd>
            <dt className="text-on-surface-variant">Phone</dt>
            <dd>{profile.phone ?? <span className="text-on-surface-variant">Not verified</span>}</dd>
            <dt className="text-on-surface-variant">Last login</dt>
            <dd>{profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : "—"}</dd>
            <dt className="text-on-surface-variant">Status</dt><dd>{profile.status}</dd>
          </dl>
        </section>
      )}
    </div>
  );

  return <AppLayout>{content}</AppLayout>;
}
