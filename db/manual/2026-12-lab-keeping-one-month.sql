-- ACDRI ERPOne, Lab (Pratham's list, item 6): the sample-keeping paragraph of the test report said "one month" in its first sentence and
-- "six months" in its second ("... in this stipulated period of six months only"). Both places say one month now.
-- Written as a NEW file because 2026-12-lab-report-wording.sql is already applied on Preview and is never edited.
--
-- It UPDATEs one phrase of the one settings row, and only where that exact phrase is still there: a paragraph an admin has already
-- rewritten in Settings > Lab work > Report texts, and the rest of the paragraph, are not touched. Safe to run twice (the second run finds
-- nothing to change).
BEGIN;

UPDATE "lab_settings"
   SET "report_keeping_text" = replace("report_keeping_text", 'in this stipulated period of six months only', 'in this stipulated period of one month only'),
       "updated_at" = now()
 WHERE "id" = 1 AND "report_keeping_text" LIKE '%in this stipulated period of six months only%';

COMMIT;
