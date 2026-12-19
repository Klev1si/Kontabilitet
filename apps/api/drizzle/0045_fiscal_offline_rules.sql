-- Arka pa lidhje: shitjet e ruajtura në shfletues dërgohen më vonë dhe bëhen kuponë fiskalë me kohën e shitjes.

GRANT SELECT, INSERT, UPDATE, DELETE ON fiscal_offline_sales TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE fiscal_offline_sales ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fiscal_offline_sales FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fiscal_offline_sales_tenant ON fiscal_offline_sales
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

-- 1) Vetëm shtohet: kuponi është shitje e re (në të njëjtin transaksion), në të njëjtën pajisje dhe me kohën e shitjes.
CREATE OR REPLACE FUNCTION fiscal_offline_sales_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Shitja pa lidhje nuk ndryshohet dhe nuk fshihet' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO c FROM fiscal_coupons WHERE id = NEW.fiscal_coupon_id AND business_id = NEW.business_id;
  IF c IS NULL OR c.type <> 'sale' OR c.device_id <> NEW.device_id OR c.issued_at <> NEW.sold_at OR c.created_at <> now() THEN
    RAISE EXCEPTION 'Shitja pa lidhje regjistrohet me një kupon shitjeje të ri, në të njëjtën pajisje dhe kohë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sold_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Shitja pa lidhje nuk ka kohë në të ardhmen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_offline_sales_guard BEFORE INSERT OR UPDATE OR DELETE ON fiscal_offline_sales
  FOR EACH ROW EXECUTE FUNCTION fiscal_offline_sales_guard();
--> statement-breakpoint

-- 2) Kuponi me kohë të shkuar lejohet si regjistrim nga blloku rezervë ose si shitje pa lidhje.
CREATE OR REPLACE FUNCTION fiscal_coupons_backdated_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.issued_at > now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk ka kohë në të ardhmen' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.issued_at < now() - interval '15 minutes'
     AND NOT EXISTS (SELECT 1 FROM fiscal_backup_coupons WHERE fiscal_coupon_id = NEW.id)
     AND NOT EXISTS (SELECT 1 FROM fiscal_offline_sales WHERE fiscal_coupon_id = NEW.id) THEN
    RAISE EXCEPTION 'Kuponi me kohë të shkuar lejohet vetëm si regjistrim nga blloku rezervë ose si shitje pa lidhje' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

-- 3) ID e shitjes nga arka vendoset vetëm kur krijohet kuponi.
CREATE OR REPLACE FUNCTION fiscal_coupons_client_id_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.client_id IS DISTINCT FROM OLD.client_id THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_coupons_client_id_guard BEFORE UPDATE OF client_id ON fiscal_coupons
  FOR EACH ROW EXECUTE FUNCTION fiscal_coupons_client_id_guard();
