-- Asetet fikse: RLS, të dhënat e amortizimit nuk ndryshojnë pasi amortizimi ka filluar,
-- amortizimi mujor dhe nxjerrja nga përdorimi postohen vetëm me regjistrimet e tyre (burimi 'assets').

GRANT SELECT, INSERT, UPDATE, DELETE ON fixed_assets TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON depreciation_runs, depreciation_lines TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fixed_assets', 'depreciation_runs', 'depreciation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Aseti: llogari aktivi e biznesit (jo 1690); pas amortizimit të parë kosto, jeta dhe fillimi nuk ndryshojnë;
--    nxjerrja nga përdorimi vetëm me regjistrimin e saj; aseti i nxjerrë dhe aseti me amortizim nuk fshihen.
CREATE OR REPLACE FUNCTION fixed_assets_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record; je record; used boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'active' OR EXISTS (SELECT 1 FROM depreciation_lines l WHERE l.asset_id = OLD.id) THEN
      RAISE EXCEPTION 'Aseti me amortizim të postuar nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  SELECT business_id, type, code INTO a FROM accounts WHERE id = NEW.account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR a.code = '1690' THEN
    RAISE EXCEPTION 'Llogaria e asetit duhet të jetë llogari aktivi e biznesit (jo amortizimi i akumuluar)' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'Aseti regjistrohet aktiv' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'disposed' THEN
    RAISE EXCEPTION 'Aseti i nxjerrë nga përdorimi nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.business_id <> OLD.business_id OR NEW.number <> OLD.number OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'Numri dhe biznesi i asetit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  used := EXISTS (SELECT 1 FROM depreciation_lines l WHERE l.asset_id = OLD.id);
  IF used AND ROW(NEW.account_id, NEW.acquisition_date, NEW.cost, NEW.salvage, NEW.life_months, NEW.depreciation_start, NEW.opening_accumulated)
     IS DISTINCT FROM ROW(OLD.account_id, OLD.acquisition_date, OLD.cost, OLD.salvage, OLD.life_months, OLD.depreciation_start, OLD.opening_accumulated) THEN
    RAISE EXCEPTION 'Pas amortizimit të parë, kosto, llogaria, jeta dhe fillimi i amortizimit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'disposed' THEN
    SELECT business_id, source, status, date, created_at INTO je FROM journal_entries WHERE id = NEW.disposal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'assets' OR je.status <> 'posted'
       OR je.date <> NEW.disposed_at OR je.created_at <> now() THEN
      RAISE EXCEPTION 'Nxjerrja nga përdorimi kërkon regjistrimin e saj kontabël' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fixed_assets_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fixed_assets
  FOR EACH ROW EXECUTE FUNCTION fixed_assets_guard();
--> statement-breakpoint

-- 2) Amortizimi mujor: krijohet i postuar me regjistrimin e vet në ditën e fundit të muajit; anulohet vetëm me storno.
CREATE OR REPLACE FUNCTION depreciation_runs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Amortizimi krijohet i postuar' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'assets'
       OR je.date <> (make_date(NEW.year, NEW.month, 1) + interval '1 month' - interval '1 day')::date THEN
      RAISE EXCEPTION 'Amortizimi postohet me regjistrimin e tij në ditën e fundit të muajit' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Amortizimi i anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.year, NEW.month, NEW.total, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM ROW(OLD.business_id, OLD.year, OLD.month, OLD.total, OLD.journal_entry_id, OLD.created_by) THEN
    RAISE EXCEPTION 'Amortizimi nuk ndryshon; anuloje dhe llogarite sërish' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të amortizimit' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM depreciation_lines l JOIN fixed_assets f ON f.id = l.asset_id
              WHERE l.run_id = NEW.id AND f.status = 'disposed') THEN
    RAISE EXCEPTION 'Amortizimi përfshin asete të nxjerra nga përdorimi dhe nuk anulohet' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER depreciation_runs_guard_trg BEFORE INSERT OR UPDATE ON depreciation_runs
  FOR EACH ROW EXECUTE FUNCTION depreciation_runs_guard();
--> statement-breakpoint

-- 3) Rreshtat: vetëm bashkë me amortizimin ose nxjerrjen nga përdorimi, për asete aktive të biznesit; nuk ndryshojnë.
CREATE OR REPLACE FUNCTION depreciation_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Rreshtat e amortizimit nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.run_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM depreciation_runs r WHERE r.id = NEW.run_id AND r.business_id = NEW.business_id AND r.created_at = now()) THEN
    RAISE EXCEPTION 'Rreshtat shtohen vetëm bashkë me amortizimin' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.disposal_entry_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM journal_entries e WHERE e.id = NEW.disposal_entry_id AND e.business_id = NEW.business_id
          AND e.source = 'assets' AND e.created_at = now()) THEN
    RAISE EXCEPTION 'Rreshtat shtohen vetëm bashkë me nxjerrjen nga përdorimi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fixed_assets f WHERE f.id = NEW.asset_id AND f.business_id = NEW.business_id
                    AND f.status = 'active' AND NEW.from_month >= f.depreciation_start) THEN
    RAISE EXCEPTION 'Aseti nuk amortizohet për këtë muaj' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER depreciation_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON depreciation_lines
  FOR EACH ROW EXECUTE FUNCTION depreciation_lines_guard();
--> statement-breakpoint

-- 4) Në fund të transaksionit: totali = shuma e rreshtave = Dr 5500 = Cr 1690 në regjistrimin e postuar;
--    amortizimi i akumuluar i asnjë aseti nuk e kalon vlerën e amortizueshme.
CREATE OR REPLACE FUNCTION depreciation_runs_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s numeric; e record; st entry_status;
BEGIN
  SELECT COALESCE(sum(amount), 0) INTO s FROM depreciation_lines WHERE run_id = NEW.id;
  SELECT status INTO st FROM journal_entries WHERE id = NEW.journal_entry_id;
  SELECT COALESCE(sum(l.debit) FILTER (WHERE a.code = '5500'), 0) AS exp, COALESCE(sum(l.credit) FILTER (WHERE a.code = '1690'), 0) AS acc,
         COALESCE(sum(l.debit + l.credit), 0) AS turnover
    INTO e FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.journal_entry_id;
  IF s <> NEW.total OR st IS DISTINCT FROM 'posted' OR e.exp <> s OR e.acc <> s OR e.turnover <> 2 * s THEN
    RAISE EXCEPTION 'Regjistrimi i amortizimit nuk përputhet me rreshtat' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER depreciation_runs_check_trg AFTER INSERT ON depreciation_runs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION depreciation_runs_check();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION depreciation_lines_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE f record; total numeric;
BEGIN
  SELECT cost, salvage, opening_accumulated INTO f FROM fixed_assets WHERE id = NEW.asset_id;
  SELECT COALESCE(sum(l.amount), 0) INTO total FROM depreciation_lines l LEFT JOIN depreciation_runs r ON r.id = l.run_id
   WHERE l.asset_id = NEW.asset_id AND (l.run_id IS NULL OR r.status = 'posted');
  IF f.opening_accumulated + total > f.cost - f.salvage THEN
    RAISE EXCEPTION 'Amortizimi i akumuluar e kalon vlerën e amortizueshme të asetit' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM depreciation_lines l LEFT JOIN depreciation_runs r ON r.id = l.run_id
              WHERE l.asset_id = NEW.asset_id AND l.id <> NEW.id AND (l.run_id IS NULL OR r.status = 'posted')
                AND daterange(l.from_month, l.to_month, '[]') && daterange(NEW.from_month, NEW.to_month, '[]')) THEN
    RAISE EXCEPTION 'Aseti është amortizuar tashmë për këta muaj' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER depreciation_lines_check_trg AFTER INSERT ON depreciation_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION depreciation_lines_check();
