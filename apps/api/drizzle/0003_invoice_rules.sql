-- Rregullat e faturave: RLS, numërimi i shitjeve, dhe fatura e lëshuar nuk ndryshohet.
-- Lëshimi i faturës poston një regjistrim në librin kryesor; anulimi e stornon atë.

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

-- 1) Rreshtat: llogaria dhe fatura të të njëjtit biznes; ndryshohen vetëm kur fatura është draft.
CREATE OR REPLACE FUNCTION invoice_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s invoice_status; a record;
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

-- 2) Faturat: kalimet e lejuara janë draft -> issued -> cancelled.
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n int; sn numeric; sv numeric; st numeric;
  je record;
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

  IF TG_OP = 'INSERT' AND NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'Fatura krijohet si draft' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'cancelled' THEN
      RAISE EXCEPTION 'Fatura e anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'issued' THEN
      -- E vetmja lejohet: anulimi me regjistrimin storno; asgjë tjetër nuk ndryshon.
      IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
         OR ROW(NEW.business_id, NEW.kind, NEW.number, NEW.sequence, NEW.partner_id, NEW.issue_date, NEW.due_date,
                NEW.currency, NEW.notes, NEW.subtotal, NEW.vat_total, NEW.total, NEW.journal_entry_id, NEW.issued_at)
            IS DISTINCT FROM
            ROW(OLD.business_id, OLD.kind, OLD.number, OLD.sequence, OLD.partner_id, OLD.issue_date, OLD.due_date,
                OLD.currency, OLD.notes, OLD.subtotal, OLD.vat_total, OLD.total, OLD.journal_entry_id, OLD.issued_at)
      THEN
        RAISE EXCEPTION 'Fatura e lëshuar nuk mund të ndryshohet; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
      END IF;
      SELECT business_id, status, reversal_of INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id THEN
        RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të faturës' USING ERRCODE = 'check_violation';
      END IF;
      NEW.cancelled_at := now();
      RETURN NEW;
    END IF;

    -- OLD.status = 'draft'
    IF NEW.status = 'cancelled' THEN
      RAISE EXCEPTION 'Drafti nuk anulohet; fshije' USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.status = 'issued' THEN
      SELECT count(*), COALESCE(sum(net), 0), COALESCE(sum(vat), 0), COALESCE(sum(total), 0)
        INTO n, sn, sv, st FROM invoice_lines WHERE invoice_id = NEW.id;
      IF n = 0 THEN
        RAISE EXCEPTION 'Fatura nuk ka rreshta' USING ERRCODE = 'check_violation';
      END IF;
      IF sn <> NEW.subtotal OR sv <> NEW.vat_total OR st <> NEW.total OR NEW.total <= 0 THEN
        RAISE EXCEPTION 'Totalet e faturës nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
      END IF;
      SELECT business_id, status, source INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
      -- Regjistrimi mund të jetë ende draft këtu (merr numrin e faturës në përshkrim);
      -- invoices_issued_posted_trg kontrollon në fund të transaksionit që është postuar.
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'invoice' THEN
        RAISE EXCEPTION 'Fatura lëshohet vetëm me regjistrimin e saj kontabël' USING ERRCODE = 'check_violation';
      END IF;

      IF NEW.kind = 'sales' THEN
        -- Numër rendor pa boshllëqe brenda vitit: 2026-0001, 2026-0002, ...
        PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.business_id::text));
        SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM invoices
         WHERE business_id = NEW.business_id AND kind = 'sales'
           AND extract(year FROM issue_date) = extract(year FROM NEW.issue_date) AND sequence IS NOT NULL;
        NEW.number := extract(year FROM NEW.issue_date)::int::text || '-' || lpad(NEW.sequence::text, 4, '0');
      ELSIF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
        RAISE EXCEPTION 'Shëno numrin e faturës së furnitorit' USING ERRCODE = 'check_violation';
      END IF;
      NEW.issued_at := now();
      RETURN NEW;
    END IF;

    -- Draft mbetet draft: shitjet nuk marrin numër para lëshimit.
    IF NEW.kind = 'sales' THEN
      NEW.number := NULL;
      NEW.sequence := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'sales' THEN
    NEW.number := NULL;
    NEW.sequence := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
--> statement-breakpoint

-- 3) Lloji i faturës nuk ndryshon pasi krijohet.
CREATE OR REPLACE FUNCTION invoices_kind_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Lloji i faturës nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_kind_fixed_trg BEFORE UPDATE OF kind ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_kind_fixed();
--> statement-breakpoint

-- 4) Në fund të transaksionit: fatura e lëshuar ka regjistrimin e postuar me shumat e faturës.
CREATE OR REPLACE FUNCTION invoices_check_issued_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s entry_status; d numeric;
BEGIN
  IF NEW.status = 'draft' THEN RETURN NULL; END IF;
  SELECT e.status, COALESCE(sum(l.debit), 0) INTO s, d
    FROM journal_entries e LEFT JOIN journal_lines l ON l.entry_id = e.id
   WHERE e.id = NEW.journal_entry_id GROUP BY e.status;
  IF s IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'Regjistrimi i faturës nuk është postuar' USING ERRCODE = 'check_violation';
  END IF;
  IF d <> NEW.total THEN
    RAISE EXCEPTION 'Regjistrimi i faturës nuk përputhet me totalin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoices_issued_posted_trg AFTER UPDATE ON invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION invoices_check_issued_posted();
