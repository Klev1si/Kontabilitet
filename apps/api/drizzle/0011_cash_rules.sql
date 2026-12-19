-- Arka: RLS, numërimi i mandateve, dokumenti nuk ndryshon, pagesat e faturave nga arka.

GRANT SELECT, INSERT, UPDATE, DELETE ON cash_registers, cash_documents TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_registers', 'cash_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Arka lidhet me 110x; banka me 11xx por jo 110x. Një llogari nuk është njëkohësisht arkë dhe bankë.
CREATE OR REPLACE FUNCTION cash_registers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM cash_documents d WHERE d.cash_register_id = OLD.id) THEN
      RAISE EXCEPTION 'Arka me dokumente nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT business_id, code, type, is_postable INTO a FROM accounts WHERE id = NEW.ledger_account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR a.code NOT LIKE '110%' OR NOT a.is_postable THEN
    RAISE EXCEPTION 'Arka lidhet me një llogari analitike 110x' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM bank_accounts b WHERE b.ledger_account_id = NEW.ledger_account_id) THEN
    RAISE EXCEPTION 'Kjo llogari përdoret nga një bankë' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ledger_account_id <> OLD.ledger_account_id
     AND EXISTS (SELECT 1 FROM cash_documents d WHERE d.cash_register_id = OLD.id) THEN
    RAISE EXCEPTION 'Llogaria e arkës me dokumente nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_registers_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON cash_registers
  FOR EACH ROW EXECUTE FUNCTION cash_registers_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION bank_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT business_id, code, type, is_postable INTO a FROM accounts WHERE id = NEW.ledger_account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR a.code NOT LIKE '11%' OR a.code LIKE '110%' OR NOT a.is_postable THEN
    RAISE EXCEPTION 'Llogaria bankare lidhet me një llogari analitike 11xx (jo 110x, që janë arka)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 2) Mandati: krijohet i postuar me regjistrimin e vet, merr numër rendor për arkë dhe vit;
--    nuk ndryshon dhe nuk fshihet; anulimi vetëm me storno.
CREATE OR REPLACE FUNCTION cash_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record; reg record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Mandati nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Mandati krijohet i postuar' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id INTO reg FROM cash_registers WHERE id = NEW.cash_register_id;
    IF reg IS NULL OR reg.business_id <> NEW.business_id THEN
      RAISE EXCEPTION 'Arka nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM partners p WHERE p.id = NEW.partner_id AND p.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Partneri nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'cash' OR je.date <> NEW.date THEN
      RAISE EXCEPTION 'Mandati postohet vetëm me regjistrimin e tij' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('cash_number:' || NEW.cash_register_id::text));
    SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM cash_documents
     WHERE cash_register_id = NEW.cash_register_id AND kind = NEW.kind
       AND extract(year FROM date) = extract(year FROM NEW.date);
    NEW.number := CASE WHEN NEW.kind = 'receipt' THEN 'MA-' ELSE 'MP-' END
      || extract(year FROM NEW.date)::int::text || '-' || lpad(NEW.sequence::text, 4, '0');
    RETURN NEW;
  END IF;

  -- UPDATE: vetëm anulimi
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Mandati i anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.cash_register_id, NEW.kind, NEW.number, NEW.sequence, NEW.date, NEW.partner_id, NEW.person,
            NEW.description, NEW.amount, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.cash_register_id, OLD.kind, OLD.number, OLD.sequence, OLD.date, OLD.partner_id, OLD.person,
            OLD.description, OLD.amount, OLD.journal_entry_id, OLD.created_by) THEN
    RAISE EXCEPTION 'Mandati nuk ndryshon; anuloje dhe bëj një të ri' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të mandatit' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_documents_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON cash_documents
  FOR EACH ROW EXECUTE FUNCTION cash_documents_guard();
--> statement-breakpoint

-- 3) Në fund të transaksionit: regjistrimi është postuar dhe lëvizja e arkës = ± shuma;
--    mandati i anuluar nuk mban pagesa faturash.
CREATE OR REPLACE FUNCTION cash_documents_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status; moved numeric; expected numeric; ledger uuid;
BEGIN
  SELECT ledger_account_id INTO ledger FROM cash_registers WHERE id = NEW.cash_register_id;
  expected := CASE WHEN NEW.kind = 'receipt' THEN NEW.amount ELSE -NEW.amount END;
  SELECT e.status INTO s FROM journal_entries e WHERE e.id = NEW.journal_entry_id;
  SELECT COALESCE(sum(l.debit - l.credit), 0) INTO moved FROM journal_lines l
   WHERE l.entry_id = NEW.journal_entry_id AND l.account_id = ledger;
  IF s IS DISTINCT FROM 'posted' OR moved <> expected THEN
    RAISE EXCEPTION 'Regjistrimi i mandatit nuk përputhet me shumën' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM invoice_payments p WHERE p.cash_document_id = NEW.id) THEN
    RAISE EXCEPTION 'Mandati i anuluar ka ende pagesa faturash' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER cash_documents_check_trg AFTER INSERT OR UPDATE ON cash_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cash_documents_check();
--> statement-breakpoint

-- 4) Pagesat: nga banka ose nga arka; mandati arkëtimi paguan shitje, mandati pagese blerje.
CREATE OR REPLACE FUNCTION invoice_payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; src_business uuid; inflow boolean; doc_status cash_doc_status; paid numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT business_id, kind, status, total, number INTO inv FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NEW.bank_transaction_id IS NOT NULL THEN
    SELECT business_id, amount > 0 INTO src_business, inflow FROM bank_transactions WHERE id = NEW.bank_transaction_id;
  ELSE
    SELECT business_id, kind = 'receipt', status INTO src_business, inflow, doc_status FROM cash_documents WHERE id = NEW.cash_document_id;
    IF doc_status IS DISTINCT FROM 'posted' THEN
      RAISE EXCEPTION 'Mandati i anuluar nuk paguan fatura' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF inv IS NULL OR src_business IS NULL OR inv.business_id <> NEW.business_id OR src_business <> NEW.business_id THEN
    RAISE EXCEPTION 'Fatura ose pagesa nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.status <> 'issued' THEN
    RAISE EXCEPTION 'Paguhen vetëm faturat e lëshuara' USING ERRCODE = 'check_violation';
  END IF;
  IF (inv.kind = 'sales') <> inflow THEN
    RAISE EXCEPTION 'Faturat e shitjes paguhen me hyrje, të blerjes me dalje' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO paid FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND id <> NEW.id;
  IF paid + NEW.amount > inv.total THEN
    RAISE EXCEPTION 'Pagesat e faturës nr. % kalojnë totalin e saj', inv.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
