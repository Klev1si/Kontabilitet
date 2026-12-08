-- Blloqet rezervë të kuponëve dhe ndërprerjet e arkës fiskale.
-- Kuponi i letrës regjistrohet më vonë si kupon fiskal shitjeje me kohën e shkruar në letër; numri i letrës
-- lidhet me kuponin vetëm këtu (protokolli i ATK-së nuk ka fushë për të).

GRANT SELECT, INSERT, UPDATE, DELETE ON fiscal_backup_books, fiscal_outages, fiscal_backup_coupons TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_backup_books', 'fiscal_outages', 'fiscal_backup_coupons'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Blloku: i pajisjes së biznesit; vargu nuk mbivendoset me një bllok tjetër të së njëjtës seri;
--    pas krijimit ndryshon vetëm shënimi dhe gjendja aktiv/joaktiv; fshihet vetëm pa kuponë.
CREATE OR REPLACE FUNCTION fiscal_backup_books_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM fiscal_backup_coupons WHERE book_id = OLD.id) THEN
      RAISE EXCEPTION 'Blloku me kuponë të shënuar nuk fshihet; çaktivizoje' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.business_id, NEW.device_id, NEW.series, NEW.first_no, NEW.last_no, NEW.received_on, NEW.created_by)
       IS DISTINCT FROM (OLD.business_id, OLD.device_id, OLD.series, OLD.first_no, OLD.last_no, OLD.received_on, OLD.created_by) THEN
      RAISE EXCEPTION 'Blloku nuk ndryshon pas regjistrimit (vetëm shënimi dhe gjendja)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fiscal_devices WHERE id = NEW.device_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Pajisja nuk u gjet' USING ERRCODE = 'check_violation';
  END IF;
  IF btrim(NEW.series) = '' THEN
    RAISE EXCEPTION 'Shëno serinë e bllokut' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM fiscal_backup_books b WHERE b.business_id = NEW.business_id AND b.id <> NEW.id
             AND upper(btrim(b.series)) = upper(btrim(NEW.series)) AND b.first_no <= NEW.last_no AND NEW.first_no <= b.last_no) THEN
    RAISE EXCEPTION 'Numrat %–% të serisë % janë te një bllok tjetër', NEW.first_no, NEW.last_no, NEW.series USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_backup_books_guard BEFORE INSERT OR UPDATE OR DELETE ON fiscal_backup_books
  FOR EACH ROW EXECUTE FUNCTION fiscal_backup_books_guard();
--> statement-breakpoint

-- 2) Ndërprerja: jo në të ardhmen; nuk mbivendoset me një tjetër të së njëjtës pajisje; pas krijimit ndryshon
--    vetëm mbarimi, arsyeja dhe njoftimi; mbarimi nuk del para kuponit të fundit të letrës; fshihet vetëm pa kuponë.
CREATE OR REPLACE FUNCTION fiscal_outages_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE last_paper timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM fiscal_backup_coupons WHERE outage_id = OLD.id) THEN
      RAISE EXCEPTION 'Ndërprerja me kuponë letre nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.business_id, NEW.device_id, NEW.started_at, NEW.created_by)
     IS DISTINCT FROM (OLD.business_id, OLD.device_id, OLD.started_at, OLD.created_by) THEN
    RAISE EXCEPTION 'Fillimi dhe pajisja e ndërprerjes nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM fiscal_devices WHERE id = NEW.device_id AND business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Pajisja nuk u gjet' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.started_at > now() + interval '5 minutes' THEN
      RAISE EXCEPTION 'Ndërprerja nuk fillon në të ardhmen' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF btrim(NEW.reason) = '' THEN
    RAISE EXCEPTION 'Shëno arsyen e ndërprerjes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.ended_at IS NOT NULL AND NEW.ended_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Mbarimi i ndërprerjes nuk është në të ardhmen' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM fiscal_outages o WHERE o.device_id = NEW.device_id AND o.id <> NEW.id
             AND tstzrange(o.started_at, coalesce(o.ended_at, 'infinity')) && tstzrange(NEW.started_at, coalesce(NEW.ended_at, 'infinity'))) THEN
    RAISE EXCEPTION 'Pajisja ka një ndërprerje tjetër në këtë kohë' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ended_at IS NOT NULL THEN
    SELECT max(issued_at) INTO last_paper FROM fiscal_backup_coupons WHERE outage_id = NEW.id;
    IF last_paper IS NOT NULL AND last_paper > NEW.ended_at THEN
      RAISE EXCEPTION 'Ndërprerja nuk mbaron para kuponit të fundit të letrës' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_outages_guard BEFORE INSERT OR UPDATE OR DELETE ON fiscal_outages
  FOR EACH ROW EXECUTE FUNCTION fiscal_outages_guard();
--> statement-breakpoint

-- 3) Kuponi i letrës: vetëm shtohet. Numri brenda vargut të bllokut aktiv, blloku dhe ndërprerja i së njëjtës pajisje,
--    koha brenda ndërprerjes. I regjistruari tregon kuponin e shitjes të krijuar në të njëjtin transaksion,
--    në të njëjtën pajisje dhe me të njëjtën kohë.
CREATE OR REPLACE FUNCTION fiscal_backup_coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE bk record; o record; c record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Kuponi i letrës nuk ndryshohet dhe nuk fshihet' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO bk FROM fiscal_backup_books WHERE id = NEW.book_id AND business_id = NEW.business_id;
  SELECT * INTO o FROM fiscal_outages WHERE id = NEW.outage_id AND business_id = NEW.business_id;
  IF bk IS NULL OR o IS NULL OR bk.device_id <> o.device_id THEN
    RAISE EXCEPTION 'Blloku dhe ndërprerja i përkasin së njëjtës pajisje' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT bk.active THEN
    RAISE EXCEPTION 'Blloku është çaktivizuar' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number < bk.first_no OR NEW.number > bk.last_no THEN
    RAISE EXCEPTION 'Numri % nuk është në bllokun % (%–%)', NEW.number, bk.series, bk.first_no, bk.last_no USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.issued_at < o.started_at OR NEW.issued_at > coalesce(o.ended_at, now()) THEN
    RAISE EXCEPTION 'Koha e kuponit të letrës duhet të jetë brenda ndërprerjes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'registered' THEN
    SELECT * INTO c FROM fiscal_coupons WHERE id = NEW.fiscal_coupon_id AND business_id = NEW.business_id;
    IF c IS NULL OR c.type <> 'sale' OR c.device_id <> bk.device_id OR c.issued_at <> NEW.issued_at OR c.created_at <> now() THEN
      RAISE EXCEPTION 'Kuponi i letrës regjistrohet me një kupon shitjeje të ri, në të njëjtën pajisje dhe kohë' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF btrim(NEW.void_reason) = '' THEN
    RAISE EXCEPTION 'Shëno arsyen pse kuponi i letrës është i prishur' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_backup_coupons_guard BEFORE INSERT OR UPDATE OR DELETE ON fiscal_backup_coupons
  FOR EACH ROW EXECUTE FUNCTION fiscal_backup_coupons_guard();
--> statement-breakpoint

-- 4) Një kupon fiskal me kohë të shkuar (më shumë se 15 minuta para transaksionit) lejohet vetëm si regjistrim
--    i një kuponi letre: kontrollohet në fund të transaksionit, kur lidhja me bllokun duhet të ekzistojë.
CREATE OR REPLACE FUNCTION fiscal_coupons_backdated_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.issued_at > now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk ka kohë në të ardhmen' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.issued_at < now() - interval '15 minutes'
     AND NOT EXISTS (SELECT 1 FROM fiscal_backup_coupons WHERE fiscal_coupon_id = NEW.id) THEN
    RAISE EXCEPTION 'Kuponi me kohë të shkuar lejohet vetëm si regjistrim i një kuponi nga blloku rezervë' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER fiscal_coupons_backdated_check AFTER INSERT ON fiscal_coupons
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fiscal_coupons_backdated_check();
