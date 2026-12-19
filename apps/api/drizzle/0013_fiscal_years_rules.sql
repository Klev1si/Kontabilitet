-- Mbyllja e vitit: RLS, regjistrimi i mbylljes në muaj të mbyllur, viti i mbyllur nuk hapet muaj për muaj.

GRANT SELECT, INSERT, UPDATE, DELETE ON fiscal_years TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE fiscal_years ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fiscal_years FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fiscal_years_tenant ON fiscal_years
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

-- 1) Postimi kontrollon periudhën dhe jep numrin. Përjashtim: regjistrimi i mbylljes së vitit dhe storno e tij,
--    që bëhen më 31.12 edhe kur dhjetori është mbyllur (rregullat 3 dhe 4 i lidhin me rreshtin e vitit).
CREATE OR REPLACE FUNCTION journal_entries_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE closing_pair boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' THEN
      RAISE EXCEPTION 'Regjistrimi i postuar nuk mund të fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    RAISE EXCEPTION 'Regjistrimi i postuar nuk mund të ndryshohet; bëj regjistrim storno' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status = 'posted' THEN
    closing_pair := NEW.source = 'closing'
      OR (NEW.reversal_of IS NOT NULL AND EXISTS (SELECT 1 FROM journal_entries o WHERE o.id = NEW.reversal_of AND o.source = 'closing'));
    IF NOT closing_pair AND EXISTS (
      SELECT 1 FROM fiscal_periods p
      WHERE p.business_id = NEW.business_id AND p.status = 'closed'
        AND p.year = extract(year FROM NEW.date) AND p.month = extract(month FROM NEW.date)
    ) THEN
      RAISE EXCEPTION 'Periudha %/% është e mbyllur', extract(month FROM NEW.date), extract(year FROM NEW.date)
        USING ERRCODE = 'check_violation';
    END IF;
    IF closing_pair AND (extract(month FROM NEW.date) <> 12 OR extract(day FROM NEW.date) <> 31) THEN
      RAISE EXCEPTION 'Regjistrimi i mbylljes së vitit bëhet më 31 dhjetor' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('journal_number:' || NEW.business_id::text));
    SELECT COALESCE(max(number), 0) + 1 INTO NEW.number FROM journal_entries WHERE business_id = NEW.business_id;
    NEW.posted_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 2) Muajt e një viti të mbyllur nuk rihapen dhe nuk fshihen; rihapet viti.
CREATE OR REPLACE FUNCTION fiscal_periods_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' AND (TG_OP = 'DELETE' OR NEW.status <> 'closed')
     AND EXISTS (SELECT 1 FROM fiscal_years y WHERE y.business_id = OLD.business_id AND y.year = OLD.year) THEN
    RAISE EXCEPTION 'Viti % është mbyllur; rihap vitin para muajve', OLD.year USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_periods_guard_trg BEFORE UPDATE OR DELETE ON fiscal_periods
  FOR EACH ROW EXECUTE FUNCTION fiscal_periods_guard();
--> statement-breakpoint

-- 3) Viti i mbyllur: nuk ndryshohet; në fund të transaksionit 12 muajt janë të mbyllur, të hyrat dhe shpenzimet
--    e vitit janë zero, dhe regjistrimi i mbylljes (nëse ka) është i postuar, `closing`, më 31.12, me rezultatin.
--    Fshihet (rihapet) vetëm pasi regjistrimi i mbylljes është stornuar.
CREATE OR REPLACE FUNCTION fiscal_years_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Viti i mbyllur nuk ndryshohet; rihape' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.closing_entry_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.reversal_of = OLD.closing_entry_id AND e.status = 'posted') THEN
    RAISE EXCEPTION 'Viti rihapet vetëm pasi stornohet regjistrimi i mbylljes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_years_guard_trg BEFORE UPDATE OR DELETE ON fiscal_years
  FOR EACH ROW EXECUTE FUNCTION fiscal_years_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fiscal_years_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE e record; n int; moved numeric;
BEGIN
  SELECT count(*) INTO n FROM fiscal_periods p
   WHERE p.business_id = NEW.business_id AND p.year = NEW.year AND p.status = 'closed';
  IF n <> 12 THEN
    RAISE EXCEPTION 'Viti % mbyllet vetëm me të 12 muajt e mbyllur', NEW.year USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM journal_lines l
      JOIN journal_entries j ON j.id = l.entry_id AND j.status = 'posted'
      JOIN accounts a ON a.id = l.account_id AND a.type IN ('revenue', 'expense')
     WHERE j.business_id = NEW.business_id AND extract(year FROM j.date) = NEW.year
     GROUP BY a.id HAVING sum(l.debit - l.credit) <> 0
  ) THEN
    RAISE EXCEPTION 'Pas mbylljes së vitit % të hyrat dhe shpenzimet duhet të jenë zero', NEW.year USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.closing_entry_id IS NULL THEN
    IF NEW.result <> 0 THEN
      RAISE EXCEPTION 'Rezultati pa regjistrim mbylljeje duhet të jetë zero' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  SELECT * INTO e FROM journal_entries WHERE id = NEW.closing_entry_id;
  IF e IS NULL OR e.business_id <> NEW.business_id OR e.status <> 'posted' OR e.source <> 'closing' OR e.date <> make_date(NEW.year, 12, 31) THEN
    RAISE EXCEPTION 'Regjistrimi i mbylljes duhet të jetë i postuar, i burimit closing, më 31.12.%', NEW.year USING ERRCODE = 'check_violation';
  END IF;
  -- Rezultati = të hyrat − shpenzimet që u mbyllën (të hyrat debitohen, shpenzimet kreditohen)
  SELECT COALESCE(sum(l.debit - l.credit), 0) INTO moved FROM journal_lines l
    JOIN accounts a ON a.id = l.account_id AND a.type IN ('revenue', 'expense')
   WHERE l.entry_id = e.id;
  IF moved <> NEW.result THEN
    RAISE EXCEPTION 'Rezultati i vitit (%) nuk përputhet me regjistrimin e mbylljes (%)', NEW.result, moved USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER fiscal_years_check_trg AFTER INSERT ON fiscal_years
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fiscal_years_check();
--> statement-breakpoint

-- 4) Regjistrimi `closing` ekziston vetëm bashkë me vitin e mbyllur; storno e tij vetëm kur viti rihapet.
CREATE OR REPLACE FUNCTION journal_entries_closing_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'posted' THEN RETURN NULL; END IF;
  IF NEW.source = 'closing' AND NOT EXISTS (SELECT 1 FROM fiscal_years y WHERE y.closing_entry_id = NEW.id) THEN
    RAISE EXCEPTION 'Regjistrimi i mbylljes bëhet vetëm duke mbyllur vitin' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reversal_of IS NOT NULL AND EXISTS (SELECT 1 FROM fiscal_years y WHERE y.closing_entry_id = NEW.reversal_of) THEN
    RAISE EXCEPTION 'Regjistrimi i mbylljes stornohet vetëm duke rihapur vitin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_closing_check_trg AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entries_closing_check();
