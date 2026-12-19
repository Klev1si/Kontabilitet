-- Pagat: RLS, punonjësi me paga nuk fshihet, listëpagesa e pandryshueshme (vetëm anulim me storno),
-- rreshtat shtohen vetëm bashkë me listëpagesën, totalet dhe regjistrimi kontabël përputhen me rreshtat.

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

-- 1) Punonjësi me paga nuk fshihet; numri personal i tij nuk ndryshon (deklaratat e kaluara i referohen).
CREATE OR REPLACE FUNCTION employees_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_lines l WHERE l.employee_id = OLD.id) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Punonjësi me paga nuk fshihet; shëno datën e largimit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.personal_no <> OLD.personal_no OR NEW.business_id <> OLD.business_id THEN
      RAISE EXCEPTION 'Numri personal i punonjësit me paga nuk ndryshon' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER employees_guard_trg BEFORE UPDATE OR DELETE ON employees
  FOR EACH ROW EXECUTE FUNCTION employees_guard();
--> statement-breakpoint

-- 2) Listëpagesa: krijohet e postuar me regjistrimin e vet në ditën e fundit të muajit;
--    nuk ndryshon dhe nuk fshihet; anulimi vetëm me storno.
CREATE OR REPLACE FUNCTION payroll_runs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Listëpagesa nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Listëpagesa krijohet e postuar' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'payroll'
       OR je.date <> (make_date(NEW.year, NEW.month, 1) + interval '1 month' - interval '1 day')::date THEN
      RAISE EXCEPTION 'Listëpagesa postohet me regjistrimin e saj në ditën e fundit të muajit' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Listëpagesa e anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.year, NEW.month, NEW.pay_date, NEW.rules_from, NEW.employee_count, NEW.gross, NEW.pension_employee,
            NEW.pension_employer, NEW.tax, NEW.net, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.year, OLD.month, OLD.pay_date, OLD.rules_from, OLD.employee_count, OLD.gross, OLD.pension_employee,
            OLD.pension_employer, OLD.tax, OLD.net, OLD.journal_entry_id, OLD.created_by) THEN
    RAISE EXCEPTION 'Listëpagesa nuk ndryshon; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të listëpagesës' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_runs_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();
--> statement-breakpoint

-- 3) Rreshtat: vetëm në transaksionin ku krijohet listëpagesa, për punonjës të të njëjtit biznes; nuk ndryshojnë.
CREATE OR REPLACE FUNCTION payroll_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Rreshtat e listëpagesës nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM payroll_runs r WHERE r.id = NEW.run_id AND r.business_id = NEW.business_id AND r.created_at = now()) THEN
    RAISE EXCEPTION 'Rreshtat shtohen vetëm bashkë me listëpagesën' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM employees e WHERE e.id = NEW.employee_id AND e.business_id = NEW.business_id AND e.personal_no = NEW.personal_no) THEN
    RAISE EXCEPTION 'Punonjësi nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payroll_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payroll_lines
  FOR EACH ROW EXECUTE FUNCTION payroll_lines_guard();
--> statement-breakpoint

-- 4) Në fund të transaksionit: totalet = shuma e rreshtave, regjistrimi i postuar ka pikërisht këto shuma.
CREATE OR REPLACE FUNCTION payroll_runs_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s record; e record; st entry_status;
BEGIN
  IF TG_OP = 'UPDATE' THEN RETURN NULL; END IF;
  SELECT count(*) AS n, COALESCE(sum(gross), 0) AS gross, COALESCE(sum(pension_employee), 0) AS pe, COALESCE(sum(pension_employer), 0) AS pr,
         COALESCE(sum(tax), 0) AS tax, COALESCE(sum(net), 0) AS net
    INTO s FROM payroll_lines WHERE run_id = NEW.id;
  IF s.n = 0 OR s.n <> NEW.employee_count OR s.gross <> NEW.gross OR s.pe <> NEW.pension_employee OR s.pr <> NEW.pension_employer
     OR s.tax <> NEW.tax OR s.net <> NEW.net THEN
    RAISE EXCEPTION 'Totalet e listëpagesës nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
  END IF;
  SELECT status INTO st FROM journal_entries WHERE id = NEW.journal_entry_id;
  SELECT COALESCE(sum(l.debit) FILTER (WHERE a.code = '5200'), 0) AS gross,
         COALESCE(sum(l.debit) FILTER (WHERE a.code = '5210'), 0) AS pr,
         COALESCE(sum(l.credit) FILTER (WHERE a.code = '2300'), 0) AS net,
         COALESCE(sum(l.credit) FILTER (WHERE a.code = '2310'), 0) AS tax,
         COALESCE(sum(l.credit) FILTER (WHERE a.code = '2320'), 0) AS pension
    INTO e FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.journal_entry_id;
  IF st IS DISTINCT FROM 'posted' OR e.gross <> NEW.gross OR e.pr <> NEW.pension_employer OR e.net <> NEW.net OR e.tax <> NEW.tax
     OR e.pension <> NEW.pension_employee + NEW.pension_employer THEN
    RAISE EXCEPTION 'Regjistrimi kontabël nuk përputhet me listëpagesën' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payroll_runs_check_trg AFTER INSERT ON payroll_runs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payroll_runs_check();
