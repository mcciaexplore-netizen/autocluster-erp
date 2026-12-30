-- Quotations (Dec 2026): follow-up reminders on the bell, 3 days after a quotation is sent and then every 7 days.
--
-- Additive only and safe to run twice: two new nullable columns. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "sent_on" date;
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "follow_up_reminded_on" date;

COMMIT;
