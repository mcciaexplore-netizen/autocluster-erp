import { AreaGate } from "@/components/auth/area-gate";
import { TrainingNav } from "@/components/training/ui";
import { SKILL_DEPT_CODES } from "@/lib/training/access";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="training.view" module="training" area="Skill Development" depts={SKILL_DEPT_CODES}>
      <TrainingNav />
      {children}
    </AreaGate>
  );
}
