-- CRM (Dec 2026): the day each person last closed the "follow-ups for today" pop-up.
--
-- Additive only and safe to run twice: one new table. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "follow_up_popup_seen" (
	"user_id" uuid PRIMARY KEY NOT NULL CONSTRAINT "follow_up_popup_seen_user_id_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE CASCADE,
	"seen_on" date NOT NULL
);

COMMIT;
