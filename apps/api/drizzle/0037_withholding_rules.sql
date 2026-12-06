-- Tatimi i mbajtur në burim në faturat e blerjes (qiraja, interesi, të drejtat pronësore, fermerët etj.).
-- Fatura mbetet me totalin e plotë; tatimi i mbajtur regjistrohet Dt 2100 / Kr 2330 në regjistrimin e faturës
-- dhe hyn si "pagesë" e faturës (withholding), kështu furnitorit i mbetet vetëm pjesa neto.

-- 0) Llogaria 2330 për bizneset ekzistuese
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '2330', 'Tatimi i mbajtur në burim i pagueshëm', 'liability', '2'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '2330');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint

-- 1) Pagesat e faturës: banka, arka, nota e kreditit ose tatimi i mbajtur (vetëm blerje, sa tatimi i faturës, në datën e saj).
CREATE OR REPLACE FUNCTION invoice_payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; src_business uuid; inflow boolean; doc_status cash_doc_status; paid numeric; cn record;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT business_id, kind, status, total, number, issue_date, wht_amount INTO inv FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NEW.withholding THEN
    IF inv IS NULL OR inv.kind <> 'purchase' OR inv.wht_amount <= 0 OR NEW.amount <> inv.wht_amount OR NEW.date <> inv.issue_date THEN
      RAISE EXCEPTION 'Tatimi i mbajtur në burim regjistrohet vetëm sa tatimi i faturës së blerjes, në datën e saj' USING ERRCODE = 'check_violation';
    END IF;
    src_business := inv.business_id;
    inflow := false;
  ELSIF NEW.credit_note_id IS NOT NULL THEN
    SELECT business_id, invoice_id, status INTO cn FROM credit_notes WHERE id = NEW.credit_note_id;
    IF cn IS NULL OR cn.invoice_id <> NEW.invoice_id OR cn.status <> 'issued' THEN
      RAISE EXCEPTION 'Nota e kreditit kompensohet vetëm me faturën e vet' USING ERRCODE = 'check_violation';
    END IF;
    src_business := cn.business_id;
    inflow := inv.kind = 'sales';
  ELSIF NEW.bank_transaction_id IS NOT NULL THEN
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
--> statement-breakpoint

-- 2) Fatura me pagesa nuk anulohet; tatimi i mbajtur hiqet bashkë me anulimin.
CREATE OR REPLACE FUNCTION invoices_no_cancel_when_paid() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled'
     AND EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = NEW.id AND NOT p.withholding) THEN
    RAISE EXCEPTION 'Fatura ka pagesa; hiq përputhjen e pagesave para anulimit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 2b) Regjistrimi i faturës: debitë = totali + tatimi i mbajtur.
CREATE OR REPLACE FUNCTION invoices_check_issued_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status; d numeric; ctl numeric; inv numeric;
BEGIN
  IF NEW.status = 'draft' THEN RETURN NULL; END IF;
  SELECT e.status, COALESCE(sum(l.debit), 0) INTO s, d
    FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id
   WHERE e.id = NEW.journal_entry_id GROUP BY e.status;
  IF s IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'Regjistrimi i faturës nuk është postuar' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT NEW.opening THEN
    -- Me tatim të mbajtur, regjistrimi ka edhe Dt 2100 / Kr 2330 sa tatimi.
    IF d <> NEW.total + NEW.wht_amount THEN
      RAISE EXCEPTION 'Regjistrimi i faturës nuk përputhet me totalin' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status = 'cancelled' THEN RETURN NULL; END IF;
  SELECT COALESCE(sum(CASE WHEN NEW.kind = 'sales' THEN l.debit - l.credit ELSE l.credit - l.debit END), 0) INTO ctl
    FROM journal_lines l JOIN accounts a ON a.id = l.account_id
   WHERE l.entry_id = NEW.journal_entry_id AND a.code = CASE WHEN NEW.kind = 'sales' THEN '1200' ELSE '2100' END;
  SELECT COALESCE(sum(total), 0) INTO inv FROM invoices
   WHERE journal_entry_id = NEW.journal_entry_id AND kind = NEW.kind AND opening AND status = 'issued';
  IF ctl <> inv THEN
    RAISE EXCEPTION 'Faturat hapëse (%) nuk përputhen me saldon fillestare të % (%)',
      inv, CASE WHEN NEW.kind = 'sales' THEN '1200' ELSE '2100' END, ctl USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

--> statement-breakpoint

-- 3) Tatimi i mbajtur ndryshon vetëm në draft.
CREATE OR REPLACE FUNCTION invoices_wht_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND ROW(NEW.wht_category, NEW.wht_rate, NEW.wht_amount) IS DISTINCT FROM ROW(OLD.wht_category, OLD.wht_rate, OLD.wht_amount) THEN
    RAISE EXCEPTION 'Tatimi i mbajtur në burim i faturës së lëshuar nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_wht_guard_trg BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_wht_guard();
--> statement-breakpoint

-- 4) Në fund të transaksionit: fatura e lëshuar me tatim ka regjistrimin Kr 2330 sa tatimi dhe pagesën "withholding";
--    drafti dhe fatura e anuluar nuk e kanë pagesën.
CREATE OR REPLACE FUNCTION invoices_wht_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r2330 numeric; p numeric;
BEGIN
  SELECT COALESCE(sum(amount), 0) INTO p FROM invoice_payments WHERE invoice_id = NEW.id AND withholding;
  IF NEW.status = 'issued' THEN
    IF p <> NEW.wht_amount THEN
      RAISE EXCEPTION 'Tatimi i mbajtur i faturës nr. % nuk është regjistruar si pagesë', NEW.number USING ERRCODE = 'check_violation';
    END IF;
    IF NOT NEW.opening THEN
      SELECT COALESCE(sum(l.credit - l.debit), 0) INTO r2330
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id
       WHERE l.entry_id = NEW.journal_entry_id AND a.code = '2330';
      IF r2330 <> NEW.wht_amount THEN
        RAISE EXCEPTION 'Regjistrimi i faturës nr. % duhet të ketë Kr 2330 sa tatimi i mbajtur', NEW.number USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF p <> 0 THEN
    RAISE EXCEPTION 'Fatura draft ose e anuluar nuk ka tatim të mbajtur të regjistruar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoices_wht_check_trg AFTER INSERT OR UPDATE ON invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION invoices_wht_check();
--> statement-breakpoint

-- 5) Notat e furnitorit nuk lejohen për faturë me tatim të mbajtur (do ndryshonte baza e tatimit të deklaruar):
--    fatura anulohet dhe regjistrohet sërish.
CREATE OR REPLACE FUNCTION credit_notes_wht_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.wht_amount > 0) THEN
    RAISE EXCEPTION 'Fatura ka tatim të mbajtur në burim: anuloje dhe regjistroje sërish në vend të notës' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER credit_notes_wht_guard_trg BEFORE INSERT ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION credit_notes_wht_guard();
--> statement-breakpoint

-- 6) Numri personal i partnerit (person fizik): 10 shifra
ALTER TABLE partners ADD CONSTRAINT partners_personal_number_ck CHECK (personal_number IS NULL OR personal_number ~ '^\d{10}$');
--> statement-breakpoint

-- 7) Pagesa "withholding" e faturës së lëshuar nuk fshihet e nuk ndryshohet më vete (vetëm me anulimin e faturës).
CREATE OR REPLACE FUNCTION invoice_payments_wht_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; p numeric;
BEGIN
  IF NOT OLD.withholding THEN RETURN NULL; END IF;
  SELECT status, wht_amount, number INTO inv FROM invoices WHERE id = OLD.invoice_id;
  IF inv.status = 'issued' THEN
    SELECT COALESCE(sum(amount), 0) INTO p FROM invoice_payments WHERE invoice_id = OLD.invoice_id AND withholding;
    IF p <> inv.wht_amount THEN
      RAISE EXCEPTION 'Tatimi i mbajtur i faturës nr. % nuk është regjistruar si pagesë', inv.number USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoice_payments_wht_check_trg AFTER UPDATE OR DELETE ON invoice_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION invoice_payments_wht_check();
