import { ActiveChip, whenIst } from "@/components/payadv/admin/shared";

/** The name, status and sign-in facts at the top of a person's page. */
export function MemberActionsHeader({ name, email, isActive, isSelf, lastSignInAt, mustChangePassword }: { name: string; email: string | null; isActive: boolean; isSelf: boolean; lastSignInAt: Date | null; mustChangePassword: boolean }) {
  return (
    <header className="mb-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-title text-3xl text-primary md:text-4xl">{name}</h1>
        <ActiveChip active={isActive} />
        {isSelf ? <span className="text-sm text-muted-foreground">(you)</span> : null}
      </div>
      <p className="mt-1 text-muted-foreground">
        {email ?? "No email"} · {lastSignInAt ? `Last signed in ${whenIst.format(lastSignInAt)}` : "Hasn't signed in yet"}
        {mustChangePassword ? " · Will choose a new password at next sign-in" : ""}
      </p>
    </header>
  );
}
