-- ACDRI ERPOne, CRM: the customer's PO file on the enquiry and who recorded the PO. Only adds empty columns; safe to run twice.
BEGIN;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_file_id" uuid CONSTRAINT "leads_po_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE set null;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_recorded_by" uuid CONSTRAINT "leads_po_recorded_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null;
COMMIT;
