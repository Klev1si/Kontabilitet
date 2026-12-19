-- Deklaratat doganore: RLS, postohen menjëherë, nuk ndryshohen; anulimi stornon regjistrimin.

GRANT SELECT, INSERT, UPDATE, DELETE ON customs_declarations TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE customs_declarations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE customs_declarations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY customs_declarations_tenant ON customs_declarations
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

CREATE OR REPLACE FUNCTION customs_declarations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deklarata doganore nuk fshihet; anuloje' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Deklarata doganore regjistrohet si e postuar' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.cost_account_id AND a.business_id = NEW.business_id)
       OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.credit_account_id AND a.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Llogaria nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.purchase_invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = NEW.purchase_invoice_id AND i.business_id = NEW.business_id AND i.kind = 'purchase'
    ) THEN
      RAISE EXCEPTION 'Fatura e lidhur duhet të jetë faturë blerjeje e këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'customs' THEN
      RAISE EXCEPTION 'Deklarata regjistrohet vetëm me regjistrimin e saj kontabël' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: e vetmja e lejuar është anulimi me storno; asgjë tjetër nuk ndryshon.
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Deklarata e anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.number, NEW.date, NEW.purchase_invoice_id, NEW.customs_value, NEW.duty, NEW.excise,
            NEW.vat_base_18, NEW.vat_18, NEW.vat_base_8, NEW.vat_8, NEW.total, NEW.cost_account_id, NEW.credit_account_id,
            NEW.notes, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.number, OLD.date, OLD.purchase_invoice_id, OLD.customs_value, OLD.duty, OLD.excise,
            OLD.vat_base_18, OLD.vat_18, OLD.vat_base_8, OLD.vat_8, OLD.total, OLD.cost_account_id, OLD.credit_account_id,
            OLD.notes, OLD.journal_entry_id, OLD.created_by)
  THEN
    RAISE EXCEPTION 'Deklarata doganore nuk ndryshohet; anuloje dhe regjistroje sërish' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të deklaratës' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER customs_declarations_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON customs_declarations
  FOR EACH ROW EXECUTE FUNCTION customs_declarations_guard();
--> statement-breakpoint

-- Në fund të transaksionit: regjistrimi është i postuar dhe kredia e tij = totali i paguar.
CREATE OR REPLACE FUNCTION customs_declarations_check_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status; c numeric;
BEGIN
  SELECT e.status, COALESCE(sum(l.credit), 0) INTO s, c
    FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id
   WHERE e.id = NEW.journal_entry_id GROUP BY e.status;
  IF s IS DISTINCT FROM 'posted' OR c <> NEW.total THEN
    RAISE EXCEPTION 'Regjistrimi i deklaratës doganore nuk përputhet me totalin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER customs_declarations_posted_trg AFTER INSERT ON customs_declarations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION customs_declarations_check_posted();
--> statement-breakpoint

-- Llogaria 2150 për bizneset ekzistuese (të rejat e marrin nga shablloni).
-- RLS vlen edhe këtu, prandaj vendoset biznesi aktiv për secilin.
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '2150', 'Detyrimet ndaj doganës', 'liability', '2'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '2150');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
