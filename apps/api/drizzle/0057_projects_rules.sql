-- Projektet (qendrat e kostos), preventivi dhe situacionet: RLS sipas biznesit dhe rregullat e lidhjeve.

GRANT SELECT, INSERT, UPDATE ON projects, project_situations TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON project_positions TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON project_situation_lines TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects', 'project_positions', 'project_situations', 'project_situation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Projekti: klienti dhe llogaria e të hyrave të të njëjtit biznes; krijuesi dhe biznesi nuk ndryshojnë.
CREATE OR REPLACE FUNCTION projects_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.business_id <> OLD.business_id OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at) THEN
    RAISE EXCEPTION 'Biznesi dhe krijuesi i projektit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM partners WHERE id = NEW.partner_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Klienti i projektit nuk është partner i këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.revenue_account_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM accounts WHERE id = NEW.revenue_account_id AND business_id = NEW.business_id AND type = 'revenue' AND is_postable) THEN
    RAISE EXCEPTION 'Llogaria e situacioneve duhet të jetë llogari analitike e të hyrave' USING ERRCODE = 'check_violation';
  END IF;
  -- Kontrata me situacione nuk mbetet pa klient
  IF TG_OP = 'UPDATE' AND NEW.partner_id IS DISTINCT FROM OLD.partner_id
     AND EXISTS (SELECT 1 FROM project_situations WHERE project_id = NEW.id) THEN
    RAISE EXCEPTION 'Projekti ka situacione: investitori nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER projects_guard_trg BEFORE INSERT OR UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION projects_guard();
--> statement-breakpoint

-- Lidhja me projektin: vetëm projekt i të njëjtit biznes; projekti i mbyllur nuk merr rreshta të rinj (përveç storno).
CREATE OR REPLACE FUNCTION project_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE p projects%ROWTYPE;
BEGIN
  IF NEW.project_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO p FROM projects WHERE id = NEW.project_id;
  IF NOT FOUND OR p.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Projekti nuk u gjet në këtë biznes' USING ERRCODE = 'check_violation';
  END IF;
  IF p.status = 'closed' THEN
    IF TG_TABLE_NAME = 'journal_lines' AND EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.entry_id AND reversal_of IS NOT NULL) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Projekti % është i mbyllur', p.code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_project_trg BEFORE INSERT OR UPDATE OF project_id ON invoice_lines FOR EACH ROW EXECUTE FUNCTION project_link_guard();
--> statement-breakpoint
CREATE TRIGGER journal_lines_project_trg BEFORE INSERT OR UPDATE OF project_id ON journal_lines FOR EACH ROW EXECUTE FUNCTION project_link_guard();
--> statement-breakpoint
CREATE TRIGGER stock_documents_project_trg BEFORE INSERT OR UPDATE OF project_id ON stock_documents FOR EACH ROW EXECUTE FUNCTION project_link_guard();
--> statement-breakpoint

-- Pozicioni: i projektit të biznesit; pas situacionit të parë sasia, çmimi, njësia dhe kodi nuk ndryshojnë.
CREATE OR REPLACE FUNCTION project_positions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'DELETE' AND NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Projekti nuk u gjet në këtë biznes' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.project_id <> OLD.project_id OR NEW.business_id <> OLD.business_id) THEN
    RAISE EXCEPTION 'Pozicioni nuk kalon në projekt tjetër' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND EXISTS (SELECT 1 FROM project_situation_lines WHERE position_id = OLD.id)
     AND (TG_OP = 'DELETE' OR NEW.quantity <> OLD.quantity OR NEW.unit_price <> OLD.unit_price OR NEW.unit <> OLD.unit OR NEW.code <> OLD.code) THEN
    RAISE EXCEPTION 'Pozicioni është në situacion: sasia, çmimi dhe njësia nuk ndryshojnë (shtoni pozicion të ri për punët shtesë)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER project_positions_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON project_positions FOR EACH ROW EXECUTE FUNCTION project_positions_guard();
--> statement-breakpoint

-- Situacioni: numri me radhë për projekt; fatura e shitjes së investitorit; pas krijimit ndryshon vetëm lidhja me faturën (kur fshihet drafti).
CREATE OR REPLACE FUNCTION project_situations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE p projects%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.invoice_id IS NOT NULL OR (NEW.id, NEW.business_id, NEW.project_id, NEW.number, NEW.date, NEW.net, NEW.retention, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.business_id, OLD.project_id, OLD.number, OLD.date, OLD.net, OLD.retention, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Situacioni nuk ndryshohet; anuloni faturën e tij' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO p FROM projects WHERE id = NEW.project_id;
  IF NOT FOUND OR p.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Projekti nuk u gjet në këtë biznes' USING ERRCODE = 'check_violation';
  END IF;
  IF p.status = 'closed' THEN
    RAISE EXCEPTION 'Projekti % është i mbyllur', p.code USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'kontabilist_app' AND NEW.created_by IS DISTINCT FROM app_current_user() THEN
    RAISE EXCEPTION 'Situacionin e krijon vetëm përdoruesi aktual' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number <> coalesce((SELECT max(number) FROM project_situations WHERE project_id = NEW.project_id), 0) + 1 THEN
    RAISE EXCEPTION 'Numri i situacionit duhet të jetë i radhës' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.invoice_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND business_id = NEW.business_id AND kind = 'sales' AND partner_id = p.partner_id) THEN
    RAISE EXCEPTION 'Situacioni faturohet te investitori i projektit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER project_situations_guard_trg BEFORE INSERT OR UPDATE ON project_situations FOR EACH ROW EXECUTE FUNCTION project_situations_guard();
--> statement-breakpoint

-- Rreshti i situacionit: pozicion i të njëjtit projekt; sasia = kumulativja − kumulativja e situacioneve të vlefshme më parë;
-- kumulativja nuk e kalon sasinë e kontraktuar.
CREATE OR REPLACE FUNCTION project_situation_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s project_situations%ROWTYPE;
DECLARE pos project_positions%ROWTYPE;
DECLARE before numeric;
BEGIN
  SELECT * INTO s FROM project_situations WHERE id = NEW.situation_id;
  SELECT * INTO pos FROM project_positions WHERE id = NEW.position_id;
  IF s.business_id <> NEW.business_id OR pos.project_id IS DISTINCT FROM s.project_id THEN
    RAISE EXCEPTION 'Pozicioni nuk është i këtij projekti' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(max(l.cumulative), 0) INTO before
    FROM project_situation_lines l
    JOIN project_situations x ON x.id = l.situation_id
    JOIN invoices i ON i.id = x.invoice_id AND i.status <> 'cancelled'
   WHERE l.position_id = NEW.position_id AND x.id <> NEW.situation_id;
  IF NEW.quantity <> NEW.cumulative - before THEN
    RAISE EXCEPTION 'Sasia e situacionit duhet të jetë diferenca nga situacioni i mëparshëm (%)', before USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.cumulative > pos.quantity THEN
    RAISE EXCEPTION 'Pozicioni %: kryer % nga % të kontraktuara', pos.code, NEW.cumulative, pos.quantity USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER project_situation_lines_guard_trg BEFORE INSERT ON project_situation_lines FOR EACH ROW EXECUTE FUNCTION project_situation_lines_guard();
