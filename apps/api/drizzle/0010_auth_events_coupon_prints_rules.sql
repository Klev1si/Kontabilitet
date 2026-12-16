-- Ngjarjet e sigurisë: vetëm shtohen. Përdoruesi sheh të vetat; pronari/administratori i zyrës
-- sheh edhe ato të anëtarëve të zyrës së vet.
GRANT SELECT, INSERT ON auth_events TO kontabilist_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON auth_events FROM kontabilist_app;
--> statement-breakpoint
ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY auth_events_select ON auth_events FOR SELECT
  USING (
    user_id = app_current_user()
    OR user_id IN (SELECT fm.user_id FROM firm_members fm WHERE fm.firm_id IN (SELECT app_admin_firm_ids()))
  );
--> statement-breakpoint
-- Hyrjet (edhe të dështuarat) shkruhen pa kontekst përdoruesi; me kontekst vetëm për veten.
CREATE POLICY auth_events_insert ON auth_events FOR INSERT
  WITH CHECK (app_current_user() IS NULL OR user_id = app_current_user());
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auth_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ngjarjet e sigurisë nuk ndryshohen dhe nuk fshihen';
END $$;
--> statement-breakpoint
CREATE TRIGGER auth_events_append_only_trg BEFORE UPDATE OR DELETE ON auth_events
  FOR EACH ROW EXECUTE FUNCTION auth_events_append_only();
--> statement-breakpoint

-- Printimet e kuponëve: RLS sipas biznesit, numërim pa boshllëqe, vetëm shtohen.
GRANT SELECT, INSERT ON fiscal_coupon_prints TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE fiscal_coupon_prints ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fiscal_coupon_prints FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fiscal_coupon_prints_tenant ON fiscal_coupon_prints
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fiscal_coupon_prints_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE expected integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Printimet e kuponit nuk ndryshohen dhe nuk fshihen';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fiscal_coupons c WHERE c.id = NEW.coupon_id AND c.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Kuponi nuk i përket biznesit';
  END IF;
  SELECT coalesce(max(print_no), 0) + 1 INTO expected FROM fiscal_coupon_prints WHERE coupon_id = NEW.coupon_id;
  IF NEW.print_no <> expected THEN
    RAISE EXCEPTION 'Numri i printimit duhet të jetë %', expected;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_coupon_prints_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_coupon_prints
  FOR EACH ROW EXECUTE FUNCTION fiscal_coupon_prints_guard();
