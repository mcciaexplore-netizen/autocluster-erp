-- After a rollback: the quotations made (or changed) in the newer version, whose units must be checked before anyone edits or sends them.
-- READ ONLY: it runs in a read-only transaction and changes nothing. The older version doesn't know units: it shows every line as hours, and
-- saving such a draft again drops the unit for good (WHERE-THINGS-ARE.md, "Rolling back").
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -v installed="'2026-12-30 18:00+05:30'" -f scripts/quotation-units-check.sql
--
-- installed: when the newer version started. A quotation is listed when it was made or changed since then, or when any line has a unit.
-- "unit lost?" says yes for a line with no unit on such a quotation: the newer version always saves one, so the older one has saved it again. A line of the first, simpler
-- layout (no facility) never had a unit code and says no.
BEGIN READ ONLY;
SELECT q.quote_no AS quotation, q.status, to_char(q.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') AS made,
       i.sort_order + 1 AS line, i.facility, i.billable_qty AS quantity, i.final_rate AS rate, coalesce(i.unit_code, '(none)') AS unit,
       CASE WHEN i.unit_code IS NULL AND i.facility IS NOT NULL THEN 'yes' ELSE 'no' END AS "unit lost?"
FROM quotations q
JOIN quotation_items i ON i.quotation_id = q.id
WHERE q.created_at >= :installed::timestamptz OR q.updated_at >= :installed::timestamptz
   OR EXISTS (SELECT 1 FROM quotation_items u WHERE u.quotation_id = q.id AND u.unit_code IS NOT NULL)
ORDER BY q.created_at, q.quote_no, i.sort_order;
ROLLBACK;
