-- Customer type (CRM Group 1, Dec 2026): a new enquiry must say MSME, OEM, Tier 1 or Tier 2, the four names that choose a quotation's list
-- rate. "Tier 1" and "Tier 2" were only customer tags, so they are added to the list of customer types (Settings > CRM), with any of the
-- other two that is missing.
--
-- Additive only and safe to run twice: it adds up to four rows to one list and changes no existing row. A name already there, hidden or
-- not and in capitals or not, is left as it is. An empty list stays empty: the app fills it the first time it is needed.
INSERT INTO "crm_customer_types" ("name", "sort_order")
SELECT v.name, (SELECT coalesce(max("sort_order"), 0) FROM "crm_customer_types") + v.n
FROM (VALUES ('MSME', 1), ('OEM', 2), ('Tier 1', 3), ('Tier 2', 4)) AS v(name, n)
WHERE EXISTS (SELECT 1 FROM "crm_customer_types")
  AND NOT EXISTS (SELECT 1 FROM "crm_customer_types" t WHERE lower(btrim(t."name")) = lower(v.name));
