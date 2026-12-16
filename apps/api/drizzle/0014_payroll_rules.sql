-- Pagat: RLS dhe rregullat në bazë.

GRANT SELECT, INSERT, UPDATE, DELETE ON employees, payroll_runs, payroll_lines TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employees', 'payroll_runs', 'payroll_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Punonjësi me paga të llogaritura nuk fshihet (çaktivizohet).
CREATE OR REPLACE FUNCTION employees_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM payroll_lines WHERE employee_id = OLD.id) THEN
      RAISE EXCEPTION 'Punonjësi ka paga të llogaritura; çaktivizoje në vend që ta fshish' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.end_date IS NOT NULL AND NEW.end_date < NEW.start_date THEN
    RAISE EXCEPTION 'Data e largimit është para datës së fillimit' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.business_id <> OLD.business_id THEN
    RAISE EXCEPTION 'Biznesi i punonjësit nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER employees_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON employees
  FOR EACH ROW EXECUTE FUNCTION employees_guard();
--> statement-breakpoint

-- Lista e pagave: drafti ndryshohet lirisht; e postuara ndryshon vetëm me pagesat dhe anulimin.
CREATE OR REPLACE FUNCTION payroll_runs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Vetëm lista draft e pagave fshihet; e postuara anulohet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.journal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Lista e pagave krijohet si draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW.business_id <> OLD.business_id OR NEW.year <> OLD.year OR NEW.month <> OLD.month THEN
    RAISE EXCEPTION 'Biznesi dhe muaji i listës së pagave nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Lista e anuluar e pagave nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'posted' THEN
    IF NEW.status = 'draft' THEN
      RAISE EXCEPTION 'Lista e postuar nuk kthehet në draft; anuloje' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.posting_date, NEW.gross, NEW.employee_pension, NEW.employer_pension, NEW.tax, NEW.net, NEW.journal_entry_id, NEW.created_by, NEW.posted_at)
       IS DISTINCT FROM
       (OLD.posting_date, OLD.gross, OLD.employee_pension, OLD.employer_pension, OLD.tax, OLD.net, OLD.journal_entry_id, OLD.created_by, OLD.posted_at) THEN
      RAISE EXCEPTION 'Lista e postuar e pagave nuk ndryshohet; anuloje dhe llogarite sërish' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.net_paid_entry_id IS NOT NULL AND NEW.net_paid_entry_id IS DISTINCT FROM OLD.net_paid_entry_id THEN
      RAISE EXCEPTION 'Pagesa e pagave neto është regjistruar tashmë' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.taxes_paid_entry_id IS NOT NULL AND NEW.taxes_paid_entry_id IS DISTINCT FROM OLD.taxes_paid_entry_id THEN
      RAISE EXCEPTION 'Pagesa e tatimit dhe kontributeve është regjistruar tashmë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelled' THEN
      NEW.cancelled_at := now();
    END IF;
    RETURN NEW;
  END IF;
  -- OLD.status = 'draft'
  IF NEW.status = 'cancelled' THEN
    RAISE EXCEPTION 'Drafti nuk anulohet; fshije' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.net_paid_entry_id IS NOT NULL OR NEW.taxes_paid_entry_id IS NOT NULL THEN
    RAISE EXCEPTION 'Pagesat regjistrohen vetëm pas postimit të listës' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'posted' THEN
    IF NEW.journal_entry_id IS NULL THEN
      RAISE EXCEPTION 'Lista e pagave postohet vetëm bashkë me regjistrimin kontabël' USING ERRCODE = 'check_violation';
    END IF;
    NEW.posted_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_runs_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();
--> statement-breakpoint

-- Totalet përputhen me rreshtat dhe regjistrimet janë të postuara (kontroll në fund të transaksionit).
CREATE OR REPLACE FUNCTION payroll_runs_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n int; g numeric; ep numeric; rp numeric; tx numeric; nt numeric;
BEGIN
  SELECT * INTO NEW FROM payroll_runs WHERE id = NEW.id;
  IF NEW IS NULL OR NEW.status = 'draft' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND status = 'posted' AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Lista e pagave duhet të ketë regjistrim kontabël të postuar' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*), COALESCE(sum(gross), 0), COALESCE(sum(employee_pension), 0), COALESCE(sum(employer_pension), 0),
         COALESCE(sum(tax), 0), COALESCE(sum(net), 0)
    INTO n, g, ep, rp, tx, nt FROM payroll_lines WHERE run_id = NEW.id;
  IF n < 1 OR (g, ep, rp, tx, nt) IS DISTINCT FROM (NEW.gross, NEW.employee_pension, NEW.employer_pension, NEW.tax, NEW.net) THEN
    RAISE EXCEPTION 'Totalet e listës së pagave nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND NOT EXISTS (
    SELECT 1 FROM journal_entries WHERE reversal_of = NEW.journal_entry_id AND status = 'posted'
  ) THEN
    RAISE EXCEPTION 'Anulimi kërkon storno të postuar të regjistrimit të pagave' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payroll_runs_check_trg AFTER INSERT OR UPDATE ON payroll_runs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payroll_runs_check();
--> statement-breakpoint

-- Rreshtat ndryshohen vetëm kur lista është draft; punonjësi i përket të njëjtit biznes.
CREATE OR REPLACE FUNCTION payroll_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r record; rid uuid;
BEGIN
  rid := CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  SELECT business_id, status INTO r FROM payroll_runs WHERE id = rid;
  -- Fshirja në kaskadë e draftit: lista nuk ekziston më.
  IF r IS NULL AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF r.status <> 'draft' THEN
    RAISE EXCEPTION 'Rreshtat e listës së postuar të pagave nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF r.business_id <> NEW.business_id
     OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = NEW.employee_id AND e.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Punonjësi nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payroll_lines
  FOR EACH ROW EXECUTE FUNCTION payroll_lines_guard();
