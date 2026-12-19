-- Parapagimet tremujore të tatimit në të ardhura: regjimi i vitit dhe deklaratat e kësteve.
-- Kësti regjistrohet Dt 1510 (parapagimi) / Kr 2400 (detyrimi ndaj ATK-së) në ditën e fundit të tremujorit;
-- pagesa te ATK-ja bëhet me bankë ose arkë në 2400. Anulimi vetëm me storno.

-- 0) Llogaria 1510 për bizneset ekzistuese
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '1510', 'Tatimi në fitim i parapaguar', 'asset', '1'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '1510');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON income_tax_years, tax_prepayments TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['income_tax_years', 'tax_prepayments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Kësti: krijohet i postuar; kur shuma > 0 ka regjistrimin e vet (burimi tax_prepayment, data = fundi i tremujorit,
--    vetëm Dt 1510 dhe Kr 2400 me shumën e këstit); nuk ndryshon dhe nuk fshihet; anulimi vetëm me storno.
CREATE OR REPLACE FUNCTION tax_prepayments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record; qend date; d1510 numeric; c2400 numeric; other int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kësti i deklaruar nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Kësti krijohet i deklaruar' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.journal_entry_id IS NOT NULL THEN
      qend := (make_date(NEW.year, NEW.quarter * 3, 1) + interval '1 month' - interval '1 day')::date;
      SELECT business_id, source, date, status INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'tax_prepayment' OR je.status <> 'posted' OR je.date <> qend THEN
        RAISE EXCEPTION 'Kësti postohet me regjistrimin e vet në ditën e fundit të tremujorit' USING ERRCODE = 'check_violation';
      END IF;
      SELECT coalesce(sum(l.debit) FILTER (WHERE a.code = '1510'), 0) - coalesce(sum(l.credit) FILTER (WHERE a.code = '1510'), 0),
             coalesce(sum(l.credit) FILTER (WHERE a.code = '2400'), 0) - coalesce(sum(l.debit) FILTER (WHERE a.code = '2400'), 0),
             count(*) FILTER (WHERE a.code NOT IN ('1510', '2400'))
        INTO d1510, c2400, other
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.entry_id = NEW.journal_entry_id;
      IF d1510 <> NEW.amount OR c2400 <> NEW.amount OR other > 0 THEN
        RAISE EXCEPTION 'Regjistrimi i këstit duhet të jetë Dt 1510 / Kr 2400 me shumën e këstit' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Kësti i anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled'
     OR ROW(NEW.business_id, NEW.year, NEW.quarter, NEW.regime, NEW.method, NEW.base, NEW.computed, NEW.amount, NEW.due, NEW.note,
            NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.year, OLD.quarter, OLD.regime, OLD.method, OLD.base, OLD.computed, OLD.amount, OLD.due, OLD.note,
            OLD.journal_entry_id, OLD.created_by) THEN
    RAISE EXCEPTION 'Kësti i deklaruar nuk ndryshon; anuloje dhe deklaroje përsëri' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.journal_entry_id IS NULL THEN
    IF NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Kësti 0 nuk ka storno' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
      RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të këstit' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER tax_prepayments_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON tax_prepayments
  FOR EACH ROW EXECUTE FUNCTION tax_prepayments_guard();
--> statement-breakpoint

-- 2) Një regjistrim i këstit i përket vetëm një kësti.
CREATE UNIQUE INDEX tax_prepayments_entry_uq ON tax_prepayments (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
