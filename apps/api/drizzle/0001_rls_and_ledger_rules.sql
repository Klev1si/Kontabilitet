-- Ndarja e bizneseve me Row-Level Security dhe rregullat e librit kryesor.
-- Aplikacioni lidhet si `kontabilist_app` (pa privilegje superuser), kështu RLS zbatohet gjithmonë.
-- Për çdo kërkesë API vendos brenda transaksionit:
--   set_config('app.user_id', <uuid>, true) dhe set_config('app.business_id', <uuid>, true)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kontabilist_app') THEN
    -- Vetëm për zhvillim. Në prodhim krijoje rolin me fjalëkalim të fortë para migrimit.
    CREATE ROLE kontabilist_app LOGIN PASSWORD 'kontabilist_app';
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kontabilist_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON audit_log FROM kontabilist_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON roles, business_categories FROM kontabilist_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_current_business() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.business_id', true), '')::uuid $$;
--> statement-breakpoint

-- ---------- Bizneset dhe anëtarësia ----------

-- Bizneset që përdoruesi aktual mund të shohë: ku është anëtar, ose të gjitha bizneset
-- e zyrës ku është pronar/administrator. SECURITY DEFINER shmang rekursionin mes politikave.
CREATE OR REPLACE FUNCTION app_visible_business_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT business_id FROM business_members WHERE user_id = app_current_user()
  UNION
  SELECT b.id FROM businesses b
    JOIN firm_members fm ON fm.firm_id = b.firm_id
   WHERE fm.user_id = app_current_user() AND fm.role IN ('owner', 'admin')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_admin_firm_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT firm_id FROM firm_members WHERE user_id = app_current_user() AND role IN ('owner', 'admin')
$$;
--> statement-breakpoint

ALTER TABLE business_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE business_members FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY business_members_select ON business_members FOR SELECT
  USING (user_id = app_current_user() OR business_id IN (SELECT app_visible_business_ids()));
--> statement-breakpoint
-- Anëtarët i shton/heq vetëm pronari ose administratori i zyrës.
CREATE POLICY business_members_write ON business_members FOR ALL
  USING (business_id IN (SELECT b.id FROM businesses b WHERE b.firm_id IN (SELECT app_admin_firm_ids())))
  WITH CHECK (business_id IN (SELECT b.id FROM businesses b WHERE b.firm_id IN (SELECT app_admin_firm_ids())));
--> statement-breakpoint

ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY businesses_select ON businesses FOR SELECT
  USING (id IN (SELECT app_visible_business_ids()));
--> statement-breakpoint
CREATE POLICY businesses_insert ON businesses FOR INSERT
  WITH CHECK (firm_id IN (SELECT app_admin_firm_ids()));
--> statement-breakpoint
CREATE POLICY businesses_update ON businesses FOR UPDATE
  USING (firm_id IN (SELECT app_admin_firm_ids()))
  WITH CHECK (firm_id IN (SELECT app_admin_firm_ids()));
--> statement-breakpoint

-- ---------- Tabelat e një biznesi: vetëm biznesi aktiv ----------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts', 'fiscal_periods', 'journal_entries', 'journal_lines', 'audit_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- ---------- Rregullat e librit kryesor ----------

-- 1) Llogaria e rreshtit duhet të jetë e të njëjtit biznes, aktive dhe analitike.
CREATE OR REPLACE FUNCTION journal_lines_check_account() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT business_id, is_postable, is_active, code INTO a FROM accounts WHERE id = NEW.account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Llogaria nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT a.is_postable OR NOT a.is_active THEN
    RAISE EXCEPTION 'Llogaria % nuk pranon regjistrime', a.code USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.id = NEW.entry_id AND e.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Regjistrimi nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_check_account_trg BEFORE INSERT OR UPDATE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION journal_lines_check_account();
--> statement-breakpoint

-- 2) Rreshtat e një regjistrimi të postuar nuk ndryshohen.
CREATE OR REPLACE FUNCTION journal_lines_lock_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status;
BEGIN
  SELECT status INTO s FROM journal_entries WHERE id = COALESCE(NEW.entry_id, OLD.entry_id);
  IF s = 'posted' THEN
    RAISE EXCEPTION 'Regjistrimi i postuar nuk mund të ndryshohet; bëj regjistrim storno' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_lock_posted_trg BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION journal_lines_lock_posted();
--> statement-breakpoint

-- 3) Regjistrimi i postuar nuk ndryshohet; postimi kontrollon periudhën dhe jep numrin rendor.
CREATE OR REPLACE FUNCTION journal_entries_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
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
    IF EXISTS (
      SELECT 1 FROM fiscal_periods p
      WHERE p.business_id = NEW.business_id AND p.status = 'closed'
        AND p.year = extract(year FROM NEW.date) AND p.month = extract(month FROM NEW.date)
    ) THEN
      RAISE EXCEPTION 'Periudha %/% është e mbyllur', extract(month FROM NEW.date), extract(year FROM NEW.date)
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('journal_number:' || NEW.business_id::text));
    SELECT COALESCE(max(number), 0) + 1 INTO NEW.number FROM journal_entries WHERE business_id = NEW.business_id;
    NEW.posted_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION journal_entries_guard();
--> statement-breakpoint

-- 4) Një regjistrim i postuar duhet të ketë të paktën 2 rreshta dhe debi = kredi.
--    Kontrollohet në fund të transaksionit (DEFERRABLE).
CREATE OR REPLACE FUNCTION journal_entries_check_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d numeric; c numeric; n int;
BEGIN
  IF NEW.status <> 'posted' THEN RETURN NULL; END IF;
  SELECT COALESCE(sum(debit), 0), COALESCE(sum(credit), 0), count(*) INTO d, c, n
    FROM journal_lines WHERE entry_id = NEW.id;
  IF n < 2 OR d <> c OR d = 0 THEN
    RAISE EXCEPTION 'Regjistrimi nuk është i balancuar (debi %, kredi %)', d, c USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced_trg AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entries_check_balanced();
