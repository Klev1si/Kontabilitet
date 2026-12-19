-- Email-et: RLS, përmbajtja e email-it nuk ndryshon (vetëm statusi i dërgimit), kujtesat vetëm për faturat
-- e shitjes të lëshuara, dhe funksionet që i japin punës në sfond bizneset dhe përdoruesit pa anashkaluar RLS.

GRANT SELECT, INSERT, UPDATE, DELETE ON reminder_settings, invoice_reminders, email_outbox, user_settings TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reminder_settings', 'invoice_reminders'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE email_outbox ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE email_outbox FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Email-et e biznesit aktiv, ose njoftimet e vetë përdoruesit.
CREATE POLICY email_outbox_owner ON email_outbox
  USING (business_id = app_current_business() OR (business_id IS NULL AND user_id = app_current_user()))
  WITH CHECK (business_id = app_current_business() OR (business_id IS NULL AND user_id = app_current_user()));
--> statement-breakpoint
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY user_settings_self ON user_settings USING (user_id = app_current_user()) WITH CHECK (user_id = app_current_user());
--> statement-breakpoint

-- 1) Email-i: futet si 'pending'; pastaj ndryshon vetëm statusi (një herë, nga 'pending'); nuk fshihet.
CREATE OR REPLACE FUNCTION email_outbox_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Email-et e dërguara nuk fshihen' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.sent_at IS NOT NULL THEN
      RAISE EXCEPTION 'Email-i regjistrohet para dërgimit' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Statusi i email-it është caktuar tashmë' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.user_id, NEW.kind, NEW."to", NEW.reply_to, NEW.subject, NEW.text, NEW.html, NEW.created_by, NEW.dedupe_key, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.user_id, OLD.kind, OLD."to", OLD.reply_to, OLD.subject, OLD.text, OLD.html, OLD.created_by, OLD.dedupe_key, OLD.created_at) THEN
    RAISE EXCEPTION 'Përmbajtja e email-it nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'pending' OR (NEW.status = 'failed') <> (NEW.error IS NOT NULL) OR (NEW.status = 'failed') = (NEW.sent_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Statusi i email-it nuk është i vlefshëm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER email_outbox_guard BEFORE INSERT OR UPDATE OR DELETE ON email_outbox
  FOR EACH ROW EXECUTE FUNCTION email_outbox_guard();
--> statement-breakpoint

-- 2) Kujtesa: faturë shitjeje e lëshuar e të njëjtit biznes, me email-in e biznesit në të njëjtin transaksion.
--    Nuk ndryshon; fshihet vetëm kur email-i dështoi (që hapi të provohet sërish).
CREATE OR REPLACE FUNCTION invoice_reminders_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE i record; e record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Kujtesa nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE id = OLD.email_id AND status = 'failed') THEN
      RAISE EXCEPTION 'Kujtesa e dërguar nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT business_id, kind, status INTO i FROM invoices WHERE id = NEW.invoice_id;
  IF i IS NULL OR i.business_id <> NEW.business_id OR i.kind <> 'sales' OR i.status <> 'issued' THEN
    RAISE EXCEPTION 'Kujtesa dërgohet vetëm për fatura shitjeje të lëshuara' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, kind, created_at INTO e FROM email_outbox WHERE id = NEW.email_id;
  IF e IS NULL OR e.business_id IS DISTINCT FROM NEW.business_id OR e.kind <> 'invoice_reminder' OR e.created_at <> now() THEN
    RAISE EXCEPTION 'Kujtesa lidhet me email-in e saj' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_reminders_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_reminders
  FOR EACH ROW EXECUTE FUNCTION invoice_reminders_guard();
--> statement-breakpoint

-- 3) Puna në sfond: bizneset me kujtesa aktive, me një pronar/administrator të zyrës në emër të të cilit punohet
--    (RLS mbetet në fuqi); dhe përdoruesit që marrin njoftimet për afatet.
CREATE OR REPLACE FUNCTION app_reminder_businesses() RETURNS TABLE (business_id uuid, acting_user uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.business_id,
         (SELECT fm.user_id FROM firm_members fm WHERE fm.firm_id = b.firm_id AND fm.role IN ('owner', 'admin')
           ORDER BY (fm.role = 'owner') DESC, fm.created_at LIMIT 1)
    FROM reminder_settings s JOIN businesses b ON b.id = s.business_id
   WHERE s.enabled
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_digest_users() RETURNS TABLE (user_id uuid, email text, full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.email, u.full_name FROM users u
   WHERE coalesce((SELECT s.deadline_digest FROM user_settings s WHERE s.user_id = u.id), true)
     AND (EXISTS (SELECT 1 FROM business_members m WHERE m.user_id = u.id)
          OR EXISTS (SELECT 1 FROM firm_members f JOIN businesses b ON b.firm_id = f.firm_id
                      WHERE f.user_id = u.id AND f.role IN ('owner', 'admin')))
   ORDER BY u.created_at
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_reminder_businesses() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_digest_users() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_reminder_businesses(), app_digest_users() TO kontabilist_app;
