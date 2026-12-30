"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { followUpsSeenAction } from "@/lib/actions/notices";

/** Today's follow-ups, once a day, when a quotation person or a head of department opens the ERP. The bell keeps them too. */
export function FollowUpPopup({ items }: { items: { text: string; link: string }[] }) {
  const [open, setOpen] = useState(false);
  // Opened after the page is there, and never inside HR Studio's frame, which shows an ERP page within an ERP page.
  useEffect(() => {
    if (window.self !== window.top) return;
    const t = setTimeout(() => setOpen(true), 0);
    return () => clearTimeout(t);
  }, []);
  const close = () => {
    setOpen(false);
    void followUpsSeenAction().catch(() => undefined);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{items.length === 1 ? "One follow-up for today" : `${items.length} follow-ups for today`}</DialogTitle>
          <DialogDescription>This shows once a day.</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-[50dvh] flex-col gap-2 overflow-y-auto">
          {items.map((i) => (
            <li key={i.link}>
              <Link href={i.link} onClick={close} className="block rounded-xl border p-3 text-base font-medium text-primary wrap-anywhere hover:border-primary/40">
                {i.text}
              </Link>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={close}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
