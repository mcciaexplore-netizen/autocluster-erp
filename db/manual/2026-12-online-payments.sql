-- Hall bookings without online payment (Settings > Website > Online payments).
-- Off by default: website bookings become requests, held for a few days; staff approve them and
-- record the payment received; the visitor sees the bank details. Additive and safe to run twice.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_online_payments boolean NOT NULL DEFAULT false;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_request_hold_days integer NOT NULL DEFAULT 3;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_bank_account_name text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_bank_name text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_bank_branch text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_bank_account_no text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_bank_ifsc text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_upi_id text;
