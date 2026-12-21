-- Lab work test reports (Dec 2026, Issue #52, follow-up): the wording ACDRI prints on its sample-wise test report.
--
-- Fills four settings of Settings > Lab work > Report layout with ACDRI's own words from its sample test report, as they are written there
-- (including their slips; nothing is corrected here): the disclaimer, the sample-keeping paragraph, the "Sample Condition" a new report
-- starts with, and the label before the request date. The two stars in the sample-keeping paragraph make "one month" and "three years" print
-- bold, as on the sample.
--
-- Each setting is filled only while it is still empty (nothing typed, or only spaces). One an admin has typed or edited is never replaced,
-- and a second run changes nothing. Adds no column and no table, deletes nothing. Run after 2026-12-lab-report-formats.sql, which adds the columns.
BEGIN;

UPDATE "lab_settings" SET "report_disclaimer" = 'This test report pertains only to the components/parts/assemblies etc actually tested at ACDRI in the presented condition based on documents/information produced / submitted by the customer. The issuance of this test report alone does not indicate any measure of approval, certification, supervision, control of quality surveillance by ACDRI of the product. No extract, abridgement or abstraction from this test report shall be published or used to advertise the product without the written consent of the MANAGING DIRECTOR, ACDRI who reserves the absolute right to agree or reject all or any of the details of any items of publicity for which consent may be sought. ACDRI is in no way responsible for any misuse of coping of any design / type / system in connection with entire component / part / assembly. Breach of any statutory provision of Indian laws of other countries, will be sole responsibility of the customer and ACDRI shall not be liable for any claims or damages, made by the any party whatsoever shall alone be liable for the same and undertakes to indemnify ACDRI in this regard. . Further the ACDRI has the right to initiate cancellation / withdrawal of the test report issued, in case of any fraud, misrepresentation, when it surfaces and come to the knowledge of ACDRI. The appropriate local courts at PUNE shall have the jurisdiction in respect of any dispute, claim or liability arising out of this report.', "updated_at" = now() WHERE "id" = 1 AND coalesce(btrim("report_disclaimer"), '') = '';

UPDATE "lab_settings" SET "report_keeping_text" = 'ACDRI will preserve the tested sample for a period of **one month** from the date of issue of test report. Queries if any regarding the sample or the test report, will be entrained/ attended to in this stipulated period of six months only. Further all the related test standard, drawing supplied by the customer, letters, email etc exchanged with respect to this test work will be preserved in our custody for a period of **three years** form the dated of this report.', "updated_at" = now() WHERE "id" = 1 AND coalesce(btrim("report_keeping_text"), '') = '';

UPDATE "lab_settings" SET "report_sample_condition" = 'Properly Packed and Labeled.', "updated_at" = now() WHERE "id" = 1 AND coalesce(btrim("report_sample_condition"), '') = '';

UPDATE "lab_settings" SET "report_trf_date_label" = 'Testing Request Form Date:', "updated_at" = now() WHERE "id" = 1 AND coalesce(btrim("report_trf_date_label"), '') = '';

COMMIT;
