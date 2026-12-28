"use client";

import React, { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "@/services/session";

const PUBLIC_PATHS = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/verify-phone",
];

// Pages a signed-in user may reach before finishing onboarding.
const ONBOARDING_ALLOWED_PATHS = [
  "/onboarding",
  "/profile",
  "/verify-email",
  "/verify-phone",
  "/change-password",
  "/forgot-password",
  "/reset-password",
];

const NextAuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, ready } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const isPublicPath = pathname !== null && PUBLIC_PATHS.includes(pathname);

  const onboardingIncomplete =
    currentUser != null &&
    !currentUser.mustChangePassword &&
    !currentUser.onboardingCompletedAt;
  const onboardingBlocked =
    onboardingIncomplete &&
    pathname !== null &&
    !ONBOARDING_ALLOWED_PATHS.includes(pathname) &&
    !isPublicPath;

  useEffect(() => {
    if (ready && !currentUser && !isPublicPath) {
      router.replace("/login");
      return;
    }
    if (
      ready &&
      currentUser?.mustChangePassword &&
      pathname !== "/change-password" &&
      !isPublicPath
    ) {
      router.replace("/change-password");
      return;
    }
    if (ready && onboardingBlocked) {
      router.replace("/onboarding");
    }
  }, [currentUser, isPublicPath, onboardingBlocked, pathname, ready, router]);

  if (
    !ready ||
    (!currentUser && !isPublicPath) ||
    (currentUser?.mustChangePassword && pathname !== "/change-password" && !isPublicPath) ||
    onboardingBlocked
  ) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center font-mono text-xs text-outline">
        {ready ? "Redirecting to sign in..." : "Restoring signed-in operator..."}
      </div>
    );
  }

  return <>{children}</>;
};

export default NextAuthGate;
