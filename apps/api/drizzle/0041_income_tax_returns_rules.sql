-- Deklarata vjetore e tatimit në të ardhura: drafti ndryshon lirshëm; e dorëzuara ngrin dhe ka regjistrimin e vet
-- (Dt 5800 tatimi / Kr 1510 këstet e vitit / Kr 2400 pjesa e mbetur, më 31.12); anulohet vetëm me storno.

-- 0) Llogaria 5800 për bizneset ekzistuese
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '5800', 'Shpenzimi i tatimit në fitim', 'expense', '5'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '5800');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON income_tax_returns TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE income_tax_returns ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE income_tax_returns FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY income_tax_returns_tenant ON income_tax_returns
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

-- 1) Kalimet e lejuara: draft → filed (me regjistrimin e saktë), filed → cancelled (me storno); asgjë tjetër pas dorëzimit.
CREATE OR REPLACE FUNCTION income_tax_returns_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record; d5800 numeric; c1510 numeric; c2400 numeric; other int; declared numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Deklarata e dorëzuar nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'Deklarata krijohet si draft' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR (OLD.status = 'draft' AND NEW.status = 'draft') THEN
    IF NEW.journal_entry_id IS NOT NULL OR NEW.reversal_entry_id IS NOT NULL OR NEW.filed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Drafti nuk ka regjistrim' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'filed' THEN
    SELECT coalesce(sum(amount), 0) INTO declared FROM tax_prepayments WHERE year = NEW.year AND status = 'posted';
    IF NEW.prepayments <> declared THEN
      RAISE EXCEPTION 'Këstet në deklaratë (%) nuk përputhen me këstet e deklaruara të vitit (%)', NEW.prepayments, declared USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.journal_entry_id IS NOT NULL THEN
      SELECT business_id, source, date, status INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'income_tax' OR je.status <> 'posted'
         OR je.date <> make_date(NEW.year, 12, 31) THEN
        RAISE EXCEPTION 'Deklarata regjistrohet me regjistrimin e vet më 31.12' USING ERRCODE = 'check_violation';
      END IF;
      SELECT coalesce(sum(l.debit - l.credit) FILTER (WHERE a.code = '5800'), 0),
             coalesce(sum(l.credit - l.debit) FILTER (WHERE a.code = '1510'), 0),
             coalesce(sum(l.credit - l.debit) FILTER (WHERE a.code = '2400'), 0),
             count(*) FILTER (WHERE a.code NOT IN ('5800', '1510', '2400'))
        INTO d5800, c1510, c2400, other
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.journal_entry_id;
      IF other > 0 OR d5800 <> NEW.tax OR c1510 <> least(NEW.tax, NEW.prepayments) OR c2400 <> greatest(NEW.payable, 0) THEN
        RAISE EXCEPTION 'Regjistrimi i deklaratës duhet të jetë Dt 5800 tatimi / Kr 1510 këstet / Kr 2400 pjesa e mbetur' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Deklarata e dorëzuar nuk ka storno' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'filed' AND NEW.status = 'cancelled' THEN
    IF ROW(NEW.business_id, NEW.year, NEW.adjustments, NEW.prior_losses, NEW.regime, NEW.revenue, NEW.expenses, NEW.profit, NEW.adjustments_total,
           NEW.taxable_before_losses, NEW.losses_used, NEW.taxable, NEW.tax, NEW.prepayments, NEW.payable, NEW.snapshot, NEW.journal_entry_id,
           NEW.filed_by, NEW.filed_at)
       IS DISTINCT FROM
       ROW(OLD.business_id, OLD.year, OLD.adjustments, OLD.prior_losses, OLD.regime, OLD.revenue, OLD.expenses, OLD.profit, OLD.adjustments_total,
           OLD.taxable_before_losses, OLD.losses_used, OLD.taxable, OLD.tax, OLD.prepayments, OLD.payable, OLD.snapshot, OLD.journal_entry_id,
           OLD.filed_by, OLD.filed_at) THEN
      RAISE EXCEPTION 'Deklarata e dorëzuar nuk ndryshon; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.journal_entry_id IS NULL THEN
      IF NEW.reversal_entry_id IS NOT NULL THEN
        RAISE EXCEPTION 'Deklarata pa tatim nuk ka storno' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
        RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të deklaratës' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    NEW.cancelled_at := now();
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Deklarata e dorëzuar nuk ndryshon; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER income_tax_returns_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON income_tax_returns
  FOR EACH ROW EXECUTE FUNCTION income_tax_returns_guard();
--> statement-breakpoint
CREATE UNIQUE INDEX income_tax_returns_entry_uq ON income_tax_returns (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
--> statement-breakpoint

-- 2) Pas dorëzimit të deklaratës vjetore këstet e atij viti nuk shtohen dhe nuk anulohen (deklarata i ka përfshirë).
CREATE OR REPLACE FUNCTION tax_prepayments_return_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM income_tax_returns r WHERE r.business_id = NEW.business_id AND r.year = NEW.year AND r.status = 'filed') THEN
    RAISE EXCEPTION 'Deklarata vjetore për % është dorëzuar; anuloje para se të ndryshosh këstet', NEW.year USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER tax_prepayments_return_guard_trg BEFORE INSERT OR UPDATE ON tax_prepayments
  FOR EACH ROW EXECUTE FUNCTION tax_prepayments_return_guard();
