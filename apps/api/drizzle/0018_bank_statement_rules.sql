-- Ekstraktet bankare: RLS dhe rregullat e barazimit në bazë.

GRANT SELECT, INSERT, UPDATE, DELETE ON bank_statements, bank_statement_lines, partner_bank_accounts TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_statements', 'bank_statement_lines', 'partner_bank_accounts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Ekstrakti: llogaria duhet të jetë llogari aktive aseti e biznesit; pas importit nuk ndryshohet.
CREATE OR REPLACE FUNCTION bank_statements_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Ekstrakti i importuar nuk ndryshohet; fshije dhe importoje sërish' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, type, is_postable, is_active INTO a FROM accounts WHERE id = NEW.money_account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR NOT a.is_postable OR NOT a.is_active THEN
    RAISE EXCEPTION 'Llogaria bankare duhet të jetë llogari aktive aseti e biznesit' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.date_from > NEW.date_to THEN
    RAISE EXCEPTION 'Periudha e ekstraktit nuk është e vlefshme' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_statements_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON bank_statements
  FOR EACH ROW EXECUTE FUNCTION bank_statements_guard();
--> statement-breakpoint

-- Rreshti: të dhënat e bankës nuk ndryshohen; barazimi kontrollohet kundrejt pagesës ose regjistrimit.
CREATE OR REPLACE FUNCTION bank_statement_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s record; p record; ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'reconciled' THEN
      RAISE EXCEPTION 'Ekstrakti ka rreshta të barazuar; zhbëji ata së pari' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT business_id, money_account_id INTO s FROM bank_statements WHERE id = NEW.statement_id;
    IF s IS NULL OR s.business_id <> NEW.business_id OR s.money_account_id <> NEW.money_account_id THEN
      RAISE EXCEPTION 'Rreshti nuk i përket këtij ekstrakti' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'open' OR NEW.payment_id IS NOT NULL OR NEW.journal_entry_id IS NOT NULL OR NEW.created_payment THEN
      RAISE EXCEPTION 'Rreshti importohet i pabarazuar' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF (NEW.business_id, NEW.statement_id, NEW.money_account_id, NEW.line_no, NEW.date, NEW.value_date, NEW.description,
      NEW.counterparty, NEW.counterparty_account, NEW.reference, NEW.amount, NEW.balance, NEW.fingerprint)
     IS DISTINCT FROM
     (OLD.business_id, OLD.statement_id, OLD.money_account_id, OLD.line_no, OLD.date, OLD.value_date, OLD.description,
      OLD.counterparty, OLD.counterparty_account, OLD.reference, OLD.amount, OLD.balance, OLD.fingerprint) THEN
    RAISE EXCEPTION 'Të dhënat e bankës në rresht nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status = 'reconciled' THEN
    IF OLD.status <> 'open' THEN
      RAISE EXCEPTION 'Vetëm rreshtat e hapur barazohen' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.payment_id IS NULL) = (NEW.journal_entry_id IS NULL) THEN
      RAISE EXCEPTION 'Rreshti barazohet ose me një pagesë ose me një regjistrim' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.payment_id IS NOT NULL THEN
      SELECT business_id, kind, status, amount, money_account_id INTO p FROM payments WHERE id = NEW.payment_id;
      IF p IS NULL OR p.business_id <> NEW.business_id OR p.status <> 'posted' THEN
        RAISE EXCEPTION 'Pagesa nuk u gjet ose është anuluar' USING ERRCODE = 'check_violation';
      END IF;
      IF p.money_account_id <> NEW.money_account_id THEN
        RAISE EXCEPTION 'Pagesa është regjistruar në një llogari tjetër bankare' USING ERRCODE = 'check_violation';
      END IF;
      IF p.amount <> abs(NEW.amount) OR (p.kind = 'receipt') <> (NEW.amount > 0) THEN
        RAISE EXCEPTION 'Shuma ose drejtimi i pagesës nuk përputhet me rreshtin e bankës' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
         WHERE e.id = NEW.journal_entry_id AND e.business_id = NEW.business_id AND e.status = 'posted'
           AND l.account_id = NEW.money_account_id
         GROUP BY e.id
        HAVING sum(l.debit) - sum(l.credit) = NEW.amount
      ) INTO ok;
      IF NOT ok THEN
        RAISE EXCEPTION 'Regjistrimi duhet të jetë i postuar dhe ta lëvizë bankën me shumën e rreshtit' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    NEW.ignore_reason := NULL;
    NEW.reconciled_at := now();
    RETURN NEW;
  END IF;

  -- open ose ignored
  IF NEW.status = 'ignored' AND OLD.status = 'reconciled' THEN
    RAISE EXCEPTION 'Zhbëje barazimin para se ta injorosh rreshtin' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.payment_id IS NOT NULL OR NEW.journal_entry_id IS NOT NULL OR NEW.created_payment THEN
    RAISE EXCEPTION 'Rreshti i pabarazuar nuk lidhet me pagesë ose regjistrim' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'ignored' AND coalesce(btrim(NEW.ignore_reason), '') = '' THEN
    RAISE EXCEPTION 'Shkruaj arsyen pse rreshti injorohet' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'open' THEN NEW.ignore_reason := NULL; END IF;
  NEW.reconciled_by := NULL;
  NEW.reconciled_at := NULL;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION bank_statement_lines_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION partner_bank_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE id = NEW.partner_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Partneri nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER partner_bank_accounts_guard_trg BEFORE INSERT OR UPDATE ON partner_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION partner_bank_accounts_guard();
