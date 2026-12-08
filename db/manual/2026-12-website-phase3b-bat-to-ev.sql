-- Website back office, Phase 3b: department code BAT becomes EV ("EV - Battery & Cell Testing").
--
-- Only copies that already ran the first version of 2026-12-website-phase3.sql have BAT (the
-- Preview copy). Anywhere else this does nothing: safe to run twice, safe to run on live.
-- No data is lost: EV is added, every row that pointed at BAT is moved to EV, then the empty
-- BAT row is removed.
--
DO $$
DECLARE
  fk record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM departments WHERE code = 'BAT') THEN
    RAISE NOTICE 'No BAT department here: nothing to rename.';
    RETURN;
  END IF;

  INSERT INTO departments (code, name, description, sort_order)
  SELECT 'EV', 'Battery & Cell Testing', description, sort_order FROM departments WHERE code = 'BAT'
  ON CONFLICT (code) DO NOTHING;

  -- Every column with a foreign key to departments(code).
  FOR fk IN
    SELECT cl.relname AS tbl, att.attname AS col
    FROM pg_constraint con
    JOIN pg_class cl ON cl.oid = con.conrelid
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'f' AND con.confrelid = 'departments'::regclass AND array_length(con.conkey, 1) = 1
  LOOP
    EXECUTE format('UPDATE %I SET %I = %L WHERE %I = %L', fk.tbl, fk.col, 'EV', fk.col, 'BAT');
  END LOOP;

  -- Columns that hold a department code without a foreign key.
  UPDATE quotation_items SET dept_code = 'EV' WHERE dept_code = 'BAT';
  UPDATE shared_devices SET dept_codes = array_replace(dept_codes, 'BAT', 'EV') WHERE 'BAT' = ANY (dept_codes);

  DELETE FROM departments WHERE code = 'BAT';
  RAISE NOTICE 'BAT renamed to EV.';
END $$;
