-- Portali i klientit: kërkesat për dokumente dhe dokumentet e ngarkuara. Ndarja sipas biznesit (RLS), asgjë nuk fshihet,
-- skedari dhe kush e ngarkoi nuk ndryshojnë; statuset ndryshojnë vetëm në drejtimet e lejuara.

GRANT SELECT, INSERT, UPDATE ON document_requests, client_documents TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_requests', 'client_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION document_requests_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kërkesa nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.fulfilled_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Kërkesa krijohet e hapur' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.business_id, NEW.title, NEW.kind, NEW.period, NEW.due_date, NEW.note, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.title, OLD.kind, OLD.period, OLD.due_date, OLD.note, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Kërkesa nuk ndryshon; anuloje dhe krijo një të re' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Kërkesa e anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = OLD.status THEN
    RAISE EXCEPTION 'Kërkesa ka tashmë këtë status' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'open' THEN
    RAISE EXCEPTION 'Anulohet vetëm kërkesa e hapur' USING ERRCODE = 'check_violation';
  END IF;
  NEW.fulfilled_at := CASE WHEN NEW.status = 'fulfilled' THEN now() END;
  NEW.cancelled_at := CASE WHEN NEW.status = 'cancelled' THEN now() END;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER document_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON document_requests
  FOR EACH ROW EXECUTE FUNCTION document_requests_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION client_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE found boolean; a record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dokumenti i klientit nuk fshihet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'new' OR NEW.processed_by IS NOT NULL OR NEW.processed_at IS NOT NULL OR NEW.response IS NOT NULL
       OR NEW.linked_entity IS NOT NULL OR NEW.attachment_id IS NOT NULL THEN
      RAISE EXCEPTION 'Dokumenti ngarkohet si i ri' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.request_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM document_requests WHERE id = NEW.request_id AND business_id = NEW.business_id AND status = 'open'
    ) THEN
      RAISE EXCEPTION 'Kërkesa nuk është e hapur' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.business_id, NEW.kind, NEW.period, NEW.note, NEW.request_id, NEW.file_name, NEW.mime_type, NEW.size, NEW.sha256, NEW.storage_key, NEW.uploaded_by, NEW.created_at)
     IS DISTINCT FROM (OLD.business_id, OLD.kind, OLD.period, OLD.note, OLD.request_id, OLD.file_name, OLD.mime_type, OLD.size, OLD.sha256, OLD.storage_key, OLD.uploaded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Skedari dhe të dhënat e ngarkimit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'new' OR NEW.status = 'new' THEN
    RAISE EXCEPTION 'Dokumenti është përpunuar tashmë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.processed_by IS NULL THEN
    RAISE EXCEPTION 'Shëno kush e përpunoi dokumentin' USING ERRCODE = 'check_violation';
  END IF;
  NEW.processed_at := now();
  IF NEW.status = 'withdrawn' AND (NEW.processed_by <> OLD.uploaded_by OR NEW.linked_entity IS NOT NULL) THEN
    RAISE EXCEPTION 'Dokumentin e tërheq vetëm kush e ngarkoi' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'rejected' AND (NEW.response IS NULL OR length(btrim(NEW.response)) < 3 OR NEW.linked_entity IS NOT NULL) THEN
    RAISE EXCEPTION 'Shëno arsyen e refuzimit' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.linked_entity IS NOT NULL THEN
    found := CASE NEW.linked_entity
      WHEN 'invoice' THEN EXISTS (SELECT 1 FROM invoices WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'asset' THEN EXISTS (SELECT 1 FROM fixed_assets WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'declaration' THEN EXISTS (SELECT 1 FROM tax_declarations WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'cash_document' THEN EXISTS (SELECT 1 FROM cash_documents WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'journal_entry' THEN EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'customs' THEN EXISTS (SELECT 1 FROM customs_declarations WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      WHEN 'credit_note' THEN EXISTS (SELECT 1 FROM credit_notes WHERE id = NEW.linked_entity_id AND business_id = NEW.business_id)
      ELSE false END;
    IF NOT found THEN
      RAISE EXCEPTION 'Dokumenti i lidhur nuk u gjet' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.attachment_id IS NOT NULL THEN
    SELECT business_id, entity, entity_id, storage_key INTO a FROM attachments WHERE id = NEW.attachment_id;
    IF a IS NULL OR a.business_id <> NEW.business_id OR a.storage_key <> NEW.storage_key
       OR a.entity IS DISTINCT FROM NEW.linked_entity OR a.entity_id IS DISTINCT FROM NEW.linked_entity_id THEN
      RAISE EXCEPTION 'Bashkëngjitja duhet të jetë i njëjti skedar te dokumenti i lidhur' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER client_documents_guard BEFORE INSERT OR UPDATE OR DELETE ON client_documents
  FOR EACH ROW EXECUTE FUNCTION client_documents_guard();
