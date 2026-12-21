-- ACDRI ERPOne, Purchase (Module 8): MOM, preferred vendors on a purchase request. Only adds. Safe to run twice. A NEW file because the
-- earlier Purchase files are already applied on Preview and are never edited.
--
--   pur_request_vendors   the vendors the person asking would prefer the goods or the work to come from. A hint for Purchase, not a
--                         rule: Purchase still asks for quotations and compares them. Goes with the request if that is ever removed;
--                         a vendor that has been named cannot be deleted (vendors are deactivated, never deleted).
--
-- No permission is added (whoever may write the request names the vendors). No row is changed or removed.
BEGIN;

CREATE TABLE IF NOT EXISTS "pur_request_vendors" (
	"request_id" uuid NOT NULL CONSTRAINT "pur_request_vendors_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE CASCADE,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_request_vendors_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_request_vendors_request_id_vendor_id_pk" PRIMARY KEY("request_id","vendor_id")
);
CREATE INDEX IF NOT EXISTS "pur_request_vendors_vendor_idx" ON "pur_request_vendors" USING btree ("vendor_id");

COMMIT;
