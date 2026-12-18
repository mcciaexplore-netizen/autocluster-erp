"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Mounts the HR Studio app (App.tsx) in the browser only, as the original always was: it reads localStorage and the
 * session on load. Everything it shows sits inside .hrs-root, where the copied stylesheets apply.
 */
const App = dynamic(() => import("./App"), {
  ssr: false,
  loading: () => <Skeleton className="h-96 rounded-2xl" role="status" aria-label="Opening HR Studio" />,
});

/** mode "setup": Settings > HR, only HR Studio's set-up screens. */
export function HrStudioRoot({ mode = "work" }: { mode?: "work" | "setup" }) {
  return (
    <div className="hrs-root">
      <App mode={mode} />
    </div>
  );
}
