-- Banka: RLS, transaksionet e importuara nuk ndryshohen, pagesat nuk e kalojnë totalin e faturës.

GRANT SELECT, INSERT, UPDATE, DELETE ON bank_accounts, bank_imports, bank_transactions, invoice_payments TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_accounts', 'bank_imports', 'bank_transactions', 'invoice_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Llogaria bankare lidhet me llogari analitike 11xx të të njëjtit biznes.
CREATE OR REPLACE FUNCTION bank_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT business_id, code, type, is_postable INTO a FROM accounts WHERE id = NEW.ledger_account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR a.code NOT LIKE '11%' OR NOT a.is_postable THEN
    RAISE EXCEPTION 'Llogaria bankare lidhet me një llogari analitike 11xx' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_accounts_guard_trg BEFORE INSERT OR UPDATE ON bank_accounts
  FOR EACH ROW EXECUTE FUNCTION bank_accounts_guard();
--> statement-breakpoint

-- 2) Transaksioni: të dhënat nga banka nuk ndryshohen; statusi ndryshon vetëm me regjistrimin kontabël.
CREATE OR REPLACE FUNCTION bank_transactions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'matched' THEN
      RAISE EXCEPTION 'Transaksioni i përputhur nuk fshihet; hiq përputhjen më parë' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'unmatched' OR NEW.journal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Transaksioni importohet i papërputhur' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bank_accounts b WHERE b.id = NEW.bank_account_id AND b.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Llogaria bankare nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(NEW.business_id, NEW.bank_account_id, NEW.import_id, NEW.date, NEW.amount, NEW.description, NEW.counterparty, NEW.reference, NEW.fingerprint)
     IS DISTINCT FROM
     ROW(OLD.business_id, OLD.bank_account_id, OLD.import_id, OLD.date, OLD.amount, OLD.description, OLD.counterparty, OLD.reference, OLD.fingerprint)
  THEN
    RAISE EXCEPTION 'Të dhënat e transaksionit nga banka nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.status = 'matched') <> (NEW.journal_entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Transaksioni i përputhur ka regjistrimin e tij kontabël, i papërputhuri jo' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'matched' AND NEW.status = 'matched' AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id THEN
    RAISE EXCEPTION 'Hiq përputhjen para se ta përputhësh sërish' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'matched' AND EXISTS (SELECT 1 FROM invoice_payments p WHERE p.bank_transaction_id = NEW.id) THEN
    RAISE EXCEPTION 'Transaksioni ka pagesa faturash; hiqi ato bashkë me përputhjen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_transactions_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON bank_transactions
  FOR EACH ROW EXECUTE FUNCTION bank_transactions_guard();
--> statement-breakpoint

-- 3) Në fund të transaksionit: i përputhuri ka regjistrim të postuar ku lëvizja e bankës = shuma.
CREATE OR REPLACE FUNCTION bank_transactions_check_matched() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status; src text; moved numeric; ledger uuid;
BEGIN
  IF NEW.status <> 'matched' THEN RETURN NULL; END IF;
  SELECT ledger_account_id INTO ledger FROM bank_accounts WHERE id = NEW.bank_account_id;
  SELECT e.status, e.source INTO s, src FROM journal_entries e WHERE e.id = NEW.journal_entry_id;
  SELECT COALESCE(sum(l.debit - l.credit), 0) INTO moved
    FROM journal_lines l WHERE l.entry_id = NEW.journal_entry_id AND l.account_id = ledger;
  IF s IS DISTINCT FROM 'posted' OR src <> 'bank' OR moved <> NEW.amount THEN
    RAISE EXCEPTION 'Regjistrimi i transaksionit bankar nuk përputhet me shumën' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bank_transactions_matched_trg AFTER INSERT OR UPDATE ON bank_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_transactions_check_matched();
--> statement-breakpoint

-- 4) Pagesat: fatura e lëshuar, drejtimi i duhur, dhe gjithsej jo më shumë se totali i faturës.
CREATE OR REPLACE FUNCTION invoice_payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; tx record; paid numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT business_id, kind, status, total, number INTO inv FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  SELECT business_id, amount INTO tx FROM bank_transactions WHERE id = NEW.bank_transaction_id;
  IF inv IS NULL OR tx IS NULL OR inv.business_id <> NEW.business_id OR tx.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Fatura ose transaksioni nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.status <> 'issued' THEN
    RAISE EXCEPTION 'Paguhen vetëm faturat e lëshuara' USING ERRCODE = 'check_violation';
  END IF;
  IF (inv.kind = 'sales') <> (tx.amount > 0) THEN
    RAISE EXCEPTION 'Faturat e shitjes paguhen me hyrje, të blerjes me dalje' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO paid FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND id <> NEW.id;
  IF paid + NEW.amount > inv.total THEN
    RAISE EXCEPTION 'Pagesat e faturës nr. % kalojnë totalin e saj', inv.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_payments_guard_trg BEFORE INSERT OR UPDATE ON invoice_payments
  FOR EACH ROW EXECUTE FUNCTION invoice_payments_guard();
--> statement-breakpoint

-- 5) Fatura me pagesa nuk anulohet.
CREATE OR REPLACE FUNCTION invoices_no_cancel_when_paid() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled'
     AND EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = NEW.id) THEN
    RAISE EXCEPTION 'Fatura ka pagesa; hiq përputhjen e pagesave para anulimit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_no_cancel_when_paid_trg BEFORE UPDATE OF status ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_no_cancel_when_paid();
