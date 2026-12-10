"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FinanceActionResult } from "@/lib/payadv/actions/finance";

/**
 * Runs one Finance server action and keeps its own error line (the original showed each step's error right under its button).
 * On success the page is refreshed so every panel reads the new stage from the server.
 */
export function useFinanceAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(fn: () => Promise<FinanceActionResult<unknown>>, after?: () => void) {
    setError(null);
    start(async () => {
      const result = await fn();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      after?.();
      router.refresh();
    });
  }
  return { pending, error, setError, run };
}
