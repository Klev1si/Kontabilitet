-- Evidenca e pagesës së kryer jashtë aplikacionit. Nuk krijon regjistrim të dytë në ditar.
CREATE TABLE tax_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  year integer NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  declaration_id uuid REFERENCES tax_declarations(id),
  prepayment_id uuid REFERENCES tax_prepayments(id),
  return_id uuid REFERENCES income_tax_returns(id),
  owner_period text CHECK (owner_period ~ '^(IS|IL)-[1-4]$|^PD-0$'),
  confirmed_on date NOT NULL,
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 100),
  amount numeric(18,2),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(declaration_id,prepayment_id,return_id,owner_period) = 1),
  CHECK ((owner_period IS NOT NULL AND amount IS NULL) OR (owner_period IS NULL AND amount IS NOT NULL AND amount > 0)),
  UNIQUE (business_id, year, owner_period)
);
--> statement-breakpoint
CREATE UNIQUE INDEX tax_confirmations_ref_uq ON tax_confirmations
  (business_id, coalesce(declaration_id,prepayment_id,return_id), lower(reference)) WHERE owner_period IS NULL;
--> statement-breakpoint
ALTER TABLE tax_confirmations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tax_confirmations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tax_confirmations_tenant ON tax_confirmations
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint
GRANT SELECT, INSERT ON tax_confirmations TO kontabilist_app;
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
