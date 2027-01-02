"use client";

import { ToastFeedback } from "@/components/ui/Toast";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-surface p-gutter">
      <ToastFeedback message="This page could not be loaded. Please try again." />
      <button type="button" onClick={reset} className="min-h-11 rounded-lg bg-primary px-4 py-2 font-semibold text-on-primary">
        Try again
      </button>
    </main>
  );
}
