-- ACDRI ERPOne, Invoicing (Module 7): what Pratik answered after the first push. Only adds, plus one guarded change to the approval table
-- (below). Safe to run twice. Written as a NEW file because 2026-12-invoicing-module.sql and 2026-12-invoicing-permissions.sql are already
-- applied on Preview and are never edited.
--
--   invoice_settings.payment_receipts   a printable receipt for each payment received (answer 6): on unless Accounts switch it off
--   invoice_settings.show_tax_summary   the GST tax summary table under the lines (answer 9): off, because ACDRI's own invoice has none
--   invoicing.view                      also Level 1 (Customer Support, who sends the invoice) and Level 5 (Assistant Manager); a head of
--                                       department and an Assistant Manager see only their own departments' invoices (answer 3)
--   invoicing.send                      NEW: send an invoice together with its test reports (answer 4): Customer Support (Level 1) and
--                                       Finance's roles (Admin, Manager, Accounts). Level 11 sends through invoicing.payments already.
--
-- The one UPDATE (answer 1: Levels 3 and 11 can ask to cancel an invoice, with a reason): approval-table row 5 "asked by" was seeded as
-- Level 4 only. It is moved to Levels 3, 4 and 11 ONLY while it still holds exactly the seeded value, so a row an admin has already
-- edited in Settings > Organisation is never overwritten. The approvers of the row are not touched.
BEGIN;

ALTER TABLE "invoice_settings" ADD COLUMN IF NOT EXISTS "payment_receipts" boolean DEFAULT true NOT NULL;
ALTER TABLE "invoice_settings" ADD COLUMN IF NOT EXISTS "show_tax_summary" boolean DEFAULT false NOT NULL;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.view' FROM "roles" r WHERE r.authority_level IN (1, 5)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.send' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Accounts') OR r.authority_level = 1
ON CONFLICT DO NOTHING;

UPDATE "approval_rules"
   SET "requested_by" = ARRAY['level:3', 'level:4', 'level:11']::text[], "updated_at" = now()
 WHERE "key" = 'invoice_or_order_cancel' AND "requested_by" = ARRAY['level:4']::text[];

COMMIT;
