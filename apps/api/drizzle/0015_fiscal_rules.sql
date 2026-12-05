-- Fiskalizimi: RLS, pajisjet me çelës të pandryshueshëm, kuponët e pandryshueshëm (vetëm gjendja e dërgimit ndryshon).

GRANT SELECT, INSERT, UPDATE, DELETE ON fiscal_settings, fiscal_devices, fiscal_coupons, fiscal_coupon_items TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_settings', 'fiscal_devices', 'fiscal_coupons', 'fiscal_coupon_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Pajisja: arka dhe llogaria e të hyrave të të njëjtit biznes; çelësi, mjedisi, dega dhe ID e POS nuk ndryshojnë;
--    certifikata vendoset një herë; pajisja me kupona nuk fshihet (çaktivizohet).
CREATE OR REPLACE FUNCTION fiscal_devices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM fiscal_coupons c WHERE c.device_id = OLD.id) THEN
      RAISE EXCEPTION 'Pajisja me kupona nuk fshihet; çaktivizoje' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.private_key_enc <> OLD.private_key_enc OR NEW.public_key_pem <> OLD.public_key_pem
      OR NEW.environment <> OLD.environment OR NEW.branch_id <> OLD.branch_id OR NEW.pos_id <> OLD.pos_id
      OR NEW.business_id <> OLD.business_id OR (OLD.certificate_pem IS NOT NULL AND NEW.certificate_pem IS DISTINCT FROM OLD.certificate_pem)) THEN
    RAISE EXCEPTION 'Çelësi, certifikata, mjedisi, dega dhe ID e POS-it nuk ndryshojnë; regjistro pajisje të re' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cash_registers r WHERE r.id = NEW.cash_register_id AND r.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Arka nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.revenue_account_id AND a.business_id = NEW.business_id
                 AND a.type = 'revenue' AND a.is_postable AND a.is_active) THEN
    RAISE EXCEPTION 'Llogaria e të hyrave duhet të jetë llogari analitike e të hyrave' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_devices_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_devices
  FOR EACH ROW EXECUTE FUNCTION fiscal_devices_guard();
--> statement-breakpoint

-- 2) Kuponi: nuk fshihet; pas krijimit ndryshon vetëm gjendja e dërgimit (pending → sent / rejected).
--    Regjistrimi kontabël është i postuar dhe nga fiskalizimi; anulimi i referohet një shitjeje të të njëjtit mjedis.
CREATE OR REPLACE FUNCTION fiscal_coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ref record; e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk fshihet; anulohet me kupon anulimi' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.business_id, NEW.device_id, NEW.coupon_no, NEW.type, NEW.reference_id, NEW.environment, NEW.verification_no,
        NEW.issued_at, NEW.date, NEW.operator, NEW.total, NEW.total_tax, NEW.total_no_tax, NEW.tax_groups, NEW.payments,
        NEW.details_b64, NEW.signature, NEW.qr_code, NEW.journal_entry_id, NEW.created_by)
       IS DISTINCT FROM
       (OLD.business_id, OLD.device_id, OLD.coupon_no, OLD.type, OLD.reference_id, OLD.environment, OLD.verification_no,
        OLD.issued_at, OLD.date, OLD.operator, OLD.total, OLD.total_tax, OLD.total_no_tax, OLD.tax_groups, OLD.payments,
        OLD.details_b64, OLD.signature, OLD.qr_code, OLD.journal_entry_id, OLD.created_by) THEN
      RAISE EXCEPTION 'Kuponi fiskal nuk ndryshohet' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Kuponi i dërguar ose i refuzuar nuk ndryshon gjendje' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO e FROM journal_entries WHERE id = NEW.journal_entry_id;
  IF e IS NULL OR e.business_id <> NEW.business_id OR e.status <> 'posted' OR e.date <> NEW.date
     OR NOT (e.source = 'fiscal' OR (NEW.type = 'cancel' AND e.source = 'reversal')) THEN
    RAISE EXCEPTION 'Kuponi kërkon regjistrimin e vet kontabël të postuar në datën e kuponit' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fiscal_devices d WHERE d.id = NEW.device_id AND d.business_id = NEW.business_id
                 AND d.active AND d.environment = NEW.environment) THEN
    RAISE EXCEPTION 'Pajisja nuk është aktive në këtë mjedis' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.type = 'cancel' THEN
    SELECT * INTO ref FROM fiscal_coupons WHERE id = NEW.reference_id;
    IF ref IS NULL OR ref.business_id <> NEW.business_id OR ref.type <> 'sale' OR ref.environment <> NEW.environment
       OR ref.total <> NEW.total THEN
      RAISE EXCEPTION 'Anulimi i referohet një kuponi shitjeje me të njëjtin total' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_coupons_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_coupons
  FOR EACH ROW EXECUTE FUNCTION fiscal_coupons_guard();
--> statement-breakpoint

-- 3) Artikujt shtohen vetëm në transaksionin ku krijohet kuponi dhe nuk ndryshojnë; në fund shuma e tyre = totali.
CREATE OR REPLACE FUNCTION fiscal_coupon_items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Artikujt e kuponit fiskal nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fiscal_coupons c WHERE c.id = NEW.coupon_id AND c.business_id = NEW.business_id AND c.created_at = now()) THEN
    RAISE EXCEPTION 'Artikujt shtohen vetëm bashkë me kuponin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_coupon_items_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_coupon_items
  FOR EACH ROW EXECUTE FUNCTION fiscal_coupon_items_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fiscal_coupons_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s numeric; n int;
BEGIN
  SELECT COALESCE(sum(total), 0), count(*) INTO s, n FROM fiscal_coupon_items WHERE coupon_id = NEW.id;
  IF n = 0 OR s <> NEW.total THEN
    RAISE EXCEPTION 'Totali i kuponit (%) nuk përputhet me artikujt (%)', NEW.total, s USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER fiscal_coupons_check_trg AFTER INSERT ON fiscal_coupons
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fiscal_coupons_check();
