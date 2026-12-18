-- One-off (Dec 2026): move the job applications that arrived as CRM enquiries (website topic "careers") into
-- job_applications, with their CV, then remove them from the CRM, where sales staff could see the applicant's details.
-- Run AFTER db/manual/2026-12-job-applications.sql. Safe to run twice: an enquiry already moved is not moved again, and
-- once the enquiries are gone there is nothing left to do. Stops (and changes nothing) if a careers enquiry has a
-- quotation, which would mean it was really a sales enquiry. The enquiry counter is left alone: its numbers never repeat.
BEGIN;

DO $$
DECLARE
  l record;
  pfx text;
  n int;
  moved int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM quotations q JOIN leads x ON x.id = q.lead_id WHERE x.website_topic = 'careers') THEN
    RAISE EXCEPTION 'A careers enquiry has a quotation: check it by hand. Nothing was changed.';
  END IF;
  SELECT COALESCE(NULLIF(split_part(COALESCE(lead_prefix, ''), '/', 1), ''), '') INTO pfx FROM settings WHERE id = 1;
  pfx := CASE WHEN COALESCE(pfx, '') = '' THEN 'JA' ELSE pfx || '/JA' END;

  FOR l IN SELECT * FROM leads WHERE website_topic = 'careers' ORDER BY created_at LOOP
    IF NOT EXISTS (SELECT 1 FROM job_applications WHERE moved_from = l.lead_no) THEN
      INSERT INTO job_application_counters (fy, last_seq) VALUES (l.fy, 1)
      ON CONFLICT (fy) DO UPDATE SET last_seq = job_application_counters.last_seq + 1
      RETURNING last_seq INTO n;
      INSERT INTO job_applications (application_no, fy, seq, opening_id, position, name, email, phone, college_or_company,
        applicant_type, qualification, message, cv_file_id, status, consent_at, came_from, moved_from, created_at, updated_at)
      VALUES (
        pfx || '/' || l.fy || '/' || lpad(n::text, 4, '0'), l.fy, n,
        (SELECT o.id FROM job_openings o
          WHERE lower(regexp_replace(o.title, '[^a-zA-Z0-9]+', ' ', 'g')) = lower(regexp_replace(COALESCE(l.website_details->>'Applying for', ''), '[^a-zA-Z0-9]+', ' ', 'g'))
          ORDER BY (o.status = 'PUBLISHED') DESC LIMIT 1),
        COALESCE(l.website_details->>'Applying for', ''),
        l.contact_name,
        COALESCE(l.email, ''),
        COALESCE(l.phone, ''),
        CASE WHEN l.company_name = l.contact_name THEN '' ELSE COALESCE(l.company_name, '') END,
        COALESCE(l.website_details->>'Applicant type', ''),
        COALESCE(l.website_details->>'Education / qualification', ''),
        COALESCE(l.notes, ''),
        (SELECT lf.file_id FROM lead_files lf WHERE lf.lead_id = l.id ORDER BY (lf.label = 'Résumé') DESC, lf.added_at LIMIT 1),
        'NEW', l.consent_at, l.came_from, l.lead_no, l.created_at, now());
      moved := moved + 1;
      RAISE NOTICE 'moved % (%) to %', l.lead_no, l.website_details->>'Applying for', pfx || '/' || l.fy || '/' || lpad(n::text, 4, '0');
    END IF;
  END LOOP;

  -- Out of the CRM: emails logged against it (they carry the applicant's address), its activity-log lines, then the
  -- enquiry itself (its files link, departments, services, tags, activities and events go with it). The CV file stays:
  -- the application now points at it.
  DELETE FROM email_log WHERE lead_id IN (SELECT id FROM leads WHERE website_topic = 'careers');
  DELETE FROM activity_log WHERE entity_type = 'lead' AND entity_id IN (SELECT id::text FROM leads WHERE website_topic = 'careers');
  DELETE FROM leads WHERE website_topic = 'careers'
    AND lead_no IN (SELECT moved_from FROM job_applications WHERE moved_from IS NOT NULL);
  IF EXISTS (SELECT 1 FROM leads WHERE website_topic = 'careers') THEN
    RAISE EXCEPTION 'A careers enquiry was not moved. Nothing was changed.';
  END IF;
  RAISE NOTICE 'moved % application(s) out of the CRM', moved;
END $$;

COMMIT;
