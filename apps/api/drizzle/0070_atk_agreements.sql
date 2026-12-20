CREATE TABLE atk_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 120),
  signed_on date NOT NULL,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX atk_agreement_reference ON atk_agreements (business_id, lower(reference));
--> statement-breakpoint
CREATE TABLE atk_installments (
  business_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  due date NOT NULL,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (business_id, agreement_id, position),
  FOREIGN KEY (business_id, agreement_id) REFERENCES atk_agreements(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE atk_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  position integer NOT NULL,
  paid_on date NOT NULL,
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 120),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,agreement_id,position) REFERENCES atk_installments(business_id,agreement_id,position) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX atk_receipt_reference ON atk_receipts (business_id,agreement_id,position,lower(reference));
--> statement-breakpoint
CREATE TABLE atk_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  as_of date NOT NULL,
  balance numeric(18,2) NOT NULL CHECK (balance >= 0),
  interest numeric(18,2) CHECK (interest >= 0),
  penalties numeric(18,2) CHECK (penalties >= 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,agreement_id) REFERENCES atk_agreements(business_id,id) ON DELETE CASCADE,
  UNIQUE (business_id,agreement_id,as_of)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['atk_agreements','atk_installments','atk_receipts','atk_statements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO kontabilist_app', t);
  END LOOP;
END $$;
--> statement-breakpoint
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
        OR EXISTS (SELECT 1 FROM tax_prepayments WHERE id = NEW.entity_id AND business_id = NEW.business_id)
        OR EXISTS (SELECT 1 FROM income_tax_returns WHERE id = NEW.entity_id AND business_id = NEW.business_id)
        OR EXISTS (SELECT 1 FROM tax_confirmations WHERE id = NEW.entity_id AND business_id = NEW.business_id AND owner_period IS NOT NULL)
        OR EXISTS (SELECT 1 FROM atk_agreements WHERE id = NEW.entity_id AND business_id = NEW.business_id)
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
