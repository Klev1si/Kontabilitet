-- Prioriteti 2: historiku i kyçjeve, turnet e arkës, dokumentet e bashkëngjitura dhe faturat me email.

GRANT SELECT ON login_events TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON cash_shifts, attachments TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_shifts', 'attachments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Kyçjet: përdoruesi sheh të vetat; pronari/administratori i zyrës sheh ato të anëtarëve të zyrës së tij.
CREATE OR REPLACE FUNCTION app_admin_member_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT fm.user_id FROM firm_members fm WHERE fm.firm_id IN (SELECT app_admin_firm_ids())
$$;
--> statement-breakpoint
ALTER TABLE login_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE login_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY login_events_read ON login_events FOR SELECT
  USING (user_id = app_current_user() OR user_id IN (SELECT app_admin_member_ids()));
--> statement-breakpoint
-- Shkrimi vetëm me këtë funksion (para kyçjes nuk ka përdorues në kontekst); përdoruesi gjendet nga email-i.
CREATE OR REPLACE FUNCTION app_record_login(p_email text, p_result login_result, p_ip text, p_user_agent text, p_user uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := p_user;
BEGIN
  IF uid IS NULL THEN
    SELECT id INTO uid FROM users WHERE lower(email) = lower(p_email);
  END IF;
  INSERT INTO login_events (user_id, email, result, ip, user_agent)
  VALUES (uid, left(lower(p_email), 320), p_result, left(p_ip, 64), left(p_user_agent, 400));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_record_login(text, login_result, text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_record_login(text, login_result, text, text, uuid) TO kontabilist_app;
--> statement-breakpoint

-- 2) Turni i arkës: hapet si 'open' me arkën e të njëjtit biznes; mbyllet një herë, me diferencën e saktë; nuk fshihet.
CREATE OR REPLACE FUNCTION cash_shifts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Turni i arkës nuk fshihet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.closed_at IS NOT NULL OR NEW.counted IS NOT NULL OR NEW.difference_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Turni hapet pa të dhënat e mbylljes' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cash_registers WHERE id = NEW.cash_register_id AND business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Arka nuk është e këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open' OR NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'Turni i mbyllur nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.cash_register_id, NEW.opened_by, NEW.opened_at, NEW.opening_balance, NEW.opening_counted, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.cash_register_id, OLD.opened_by, OLD.opened_at, OLD.opening_balance, OLD.opening_counted, OLD.created_at) THEN
    RAISE EXCEPTION 'Të dhënat e hapjes së turnit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.difference <> NEW.counted - NEW.expected OR (NEW.difference <> 0) <> (NEW.difference_entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Diferenca e turnit nuk përputhet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_shifts_guard BEFORE INSERT OR UPDATE OR DELETE ON cash_shifts
  FOR EACH ROW EXECUTE FUNCTION cash_shifts_guard();
--> statement-breakpoint

-- 3) Bashkëngjitjet: dokumenti duhet të jetë i të njëjtit biznes; vetëm shënohen si të fshira (një herë).
CREATE OR REPLACE FUNCTION attachments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE found boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Bashkëngjitja nuk fshihet nga baza' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Bashkëngjitja e re nuk është e fshirë' USING ERRCODE = 'check_violation';
    END IF;
    found := CASE NEW.entity
      WHEN 'invoice' THEN EXISTS (SELECT 1 FROM invoices WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'asset' THEN EXISTS (SELECT 1 FROM fixed_assets WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'declaration' THEN EXISTS (SELECT 1 FROM tax_declarations WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'cash_document' THEN EXISTS (SELECT 1 FROM cash_documents WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'journal_entry' THEN EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'customs' THEN EXISTS (SELECT 1 FROM customs_declarations WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      WHEN 'credit_note' THEN EXISTS (SELECT 1 FROM credit_notes WHERE id = NEW.entity_id AND business_id = NEW.business_id)
      ELSE false END;
    IF NOT found THEN
      RAISE EXCEPTION 'Dokumenti i bashkëngjitjes nuk u gjet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL
     OR (NEW.business_id, NEW.entity, NEW.entity_id, NEW.file_name, NEW.mime_type, NEW.size, NEW.sha256, NEW.storage_key, NEW.uploaded_by, NEW.created_at)
        IS DISTINCT FROM (OLD.business_id, OLD.entity, OLD.entity_id, OLD.file_name, OLD.mime_type, OLD.size, OLD.sha256, OLD.storage_key, OLD.uploaded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Bashkëngjitja vetëm shënohet si e fshirë' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER attachments_guard BEFORE INSERT OR UPDATE OR DELETE ON attachments
  FOR EACH ROW EXECUTE FUNCTION attachments_guard();
--> statement-breakpoint

-- 4) Email-et: fatura e dërguar mbetet pjesë e përmbajtjes që nuk ndryshon; email-i 'invoice' lidhet me një
--    faturë shitjeje të lëshuar të të njëjtit biznes.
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
    IF (NEW.kind::text = 'invoice') <> (NEW.invoice_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Email-i i faturës lidhet me faturën' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND business_id = NEW.business_id AND kind = 'sales' AND status IN ('issued', 'cancelled')
    ) THEN
      RAISE EXCEPTION 'Dërgohen vetëm faturat e shitjes të lëshuara' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Statusi i email-it është caktuar tashmë' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.user_id, NEW.kind, NEW."to", NEW.reply_to, NEW.subject, NEW.text, NEW.html, NEW.created_by, NEW.dedupe_key, NEW.invoice_id, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.user_id, OLD.kind, OLD."to", OLD.reply_to, OLD.subject, OLD.text, OLD.html, OLD.created_by, OLD.dedupe_key, OLD.invoice_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Përmbajtja e email-it nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'pending' OR (NEW.status = 'failed') <> (NEW.error IS NOT NULL) OR (NEW.status = 'failed') = (NEW.sent_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Statusi i email-it nuk është i vlefshëm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
