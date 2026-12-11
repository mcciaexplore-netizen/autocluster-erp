"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveMealsLinksAction } from "@/lib/actions/meals";

/** Settings > Meals: the meal app's admin and scanner addresses. */
export function MealsForm({ adminUrl, scannerUrl }: { adminUrl: string; scannerUrl: string }) {
  const [admin, setAdmin] = useState(adminUrl);
  const [scanner, setScanner] = useState(scannerUrl);
  const [pending, start] = useTransition();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await saveMealsLinksAction({ adminUrl: admin, scannerUrl: scanner });
      if (r.ok) toast.success(admin.trim() ? "The meal app is linked." : "Saved. The meal app isn't linked.");
      else toast.error(r.message);
    });
  };
  return (
    <form onSubmit={save} className="flex max-w-xl flex-col gap-5 rounded-2xl border bg-card p-5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="meals-admin">Admin address</Label>
        <Input id="meals-admin" type="url" inputMode="url" placeholder="https://meals.example.com/admin" value={admin} onChange={(e) => setAdmin(e.target.value)} />
        <p className="text-xs text-muted-foreground">The Meals entry in the menu opens this in a new tab. Leave empty to unlink.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="meals-scanner">Scanner address</Label>
        <Input id="meals-scanner" type="url" inputMode="url" placeholder="https://meals.example.com/scan" value={scanner} onChange={(e) => setScanner(e.target.value)} />
        <p className="text-xs text-muted-foreground">The page the scanner phones open. Shown on the Meals page for reference.</p>
      </div>
      <div>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </div>
    </form>
  );
}
