-- Faturat: RLS, numërimi i faturave të shitjes dhe rregullat që i mbrojnë pasi lëshohen.

GRANT SELECT, INSERT, UPDATE, DELETE ON partners, invoices, invoice_lines TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['partners', 'invoices', 'invoice_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Rreshtat: llogaria dhe fatura e të njëjtit biznes; ndryshohen vetëm sa fatura është draft.
CREATE OR REPLACE FUNCTION invoice_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record; s invoice_status;
BEGIN
  SELECT status INTO s FROM invoices WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF s IS NOT NULL AND s <> 'draft' THEN
    RAISE EXCEPTION 'Fatura e lëshuar nuk mund të ndryshohet; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Fatura nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, is_postable, is_active, code INTO a FROM accounts WHERE id = NEW.account_id;
  IF a IS NULL OR a.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Llogaria nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT a.is_postable OR NOT a.is_active THEN
    RAISE EXCEPTION 'Llogaria % nuk pranon regjistrime', a.code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_lines_guard();
--> statement-breakpoint

-- 2) Fatura: draft -> issued -> cancelled. Pas lëshimit ndryshon vetëm anulimi dhe fiskalizimi.
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Vetëm faturat draft fshihen; fatura e lëshuar anulohet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM partners p WHERE p.id = NEW.partner_id AND p.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Partneri nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.seq IS NOT NULL OR NEW.journal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Fatura krijohet si draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.business_id <> OLD.business_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Biznesi dhe lloji i faturës nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Fatura e anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'issued' THEN
    IF (NEW.number, NEW.seq_year, NEW.seq, NEW.partner_id, NEW.issue_date, NEW.due_date, NEW.currency, NEW.notes,
        NEW.net_total, NEW.vat_total, NEW.gross_total, NEW.journal_entry_id, NEW.created_by, NEW.issued_at)
       IS DISTINCT FROM
       (OLD.number, OLD.seq_year, OLD.seq, OLD.partner_id, OLD.issue_date, OLD.due_date, OLD.currency, OLD.notes,
        OLD.net_total, OLD.vat_total, OLD.gross_total, OLD.journal_entry_id, OLD.created_by, OLD.issued_at) THEN
      RAISE EXCEPTION 'Fatura e lëshuar nuk mund të ndryshohet; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'draft' THEN
      RAISE EXCEPTION 'Fatura e lëshuar nuk kthehet në draft' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelled' THEN
      IF OLD.fiscal_status = 'fiscalized' THEN
        RAISE EXCEPTION 'Fatura e fiskalizuar nuk anulohet; lësho faturë korrigjuese (kreditore)' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.cancel_entry_id IS NULL THEN
        RAISE EXCEPTION 'Anulimi kërkon regjistrimin storno' USING ERRCODE = 'check_violation';
      END IF;
      NEW.cancelled_at := now();
    END IF;
    RETURN NEW;
  END IF;

  -- OLD.status = 'draft'
  IF NEW.status = 'cancelled' THEN
    RAISE EXCEPTION 'Drafti nuk anulohet; fshije' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'issued' THEN
    IF NEW.journal_entry_id IS NULL THEN
      RAISE EXCEPTION 'Fatura lëshohet vetëm bashkë me regjistrimin kontabël' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Regjistrimi kontabël nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'sale' THEN
      -- Numër rendor pa boshllëqe për çdo vit; jepet vetëm një herë, kur fatura lëshohet.
      PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.business_id::text));
      NEW.seq_year := extract(year FROM NEW.issue_date)::int;
      SELECT COALESCE(max(seq), 0) + 1 INTO NEW.seq FROM invoices
       WHERE business_id = NEW.business_id AND kind = 'sale' AND seq_year = NEW.seq_year;
      NEW.number := NEW.seq_year::text || '-' || lpad(NEW.seq::text, 5, '0');
    ELSIF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
      RAISE EXCEPTION 'Fatura e blerjes kërkon numrin e faturës së furnitorit' USING ERRCODE = 'check_violation';
    END IF;
    NEW.issued_at := now();
  ELSIF NEW.kind = 'sale' AND (NEW.seq IS NOT NULL OR NEW.seq_year IS NOT NULL) THEN
    RAISE EXCEPTION 'Numri i faturës së shitjes jepet nga sistemi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
--> statement-breakpoint

-- 3) Fatura jo-draft: totalet = shuma e rreshtave, të paktën një rresht, dhe regjistrimi kontabël i postuar.
--    Kontrollohet në fund të transaksionit (numri i faturës jepet para se regjistrimi të postohet).
CREATE OR REPLACE FUNCTION invoices_check_totals() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n int; sn numeric; sv numeric; sg numeric;
BEGIN
  IF NEW.status = 'draft' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND status = 'posted') THEN
    RAISE EXCEPTION 'Regjistrimi kontabël i faturës duhet të jetë i postuar' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND NOT EXISTS (
    SELECT 1 FROM journal_entries WHERE id = NEW.cancel_entry_id AND status = 'posted' AND reversal_of = NEW.journal_entry_id
  ) THEN
    RAISE EXCEPTION 'Anulimi kërkon storno të postuar të regjistrimit të faturës' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*), COALESCE(sum(net), 0), COALESCE(sum(vat), 0), COALESCE(sum(gross), 0) INTO n, sn, sv, sg
    FROM invoice_lines WHERE invoice_id = NEW.id;
  IF n < 1 OR sn <> NEW.net_total OR sv <> NEW.vat_total OR sg <> NEW.gross_total THEN
    RAISE EXCEPTION 'Totalet e faturës nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoices_totals_trg AFTER INSERT OR UPDATE ON invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION invoices_check_totals();
