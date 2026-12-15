-- Pagesat dhe faturat kreditore: RLS dhe rregullat në bazë.

GRANT SELECT, INSERT, UPDATE, DELETE ON payments, payment_allocations TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payments', 'payment_allocations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

ALTER TABLE invoices ADD CONSTRAINT invoices_credit_note_of_fk FOREIGN KEY (credit_note_of) REFERENCES invoices(id);
--> statement-breakpoint

-- ---------- Faturat: rregullat e faturës kreditore ----------

CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE o record;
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

  IF NEW.credit_note_of IS NOT NULL AND NEW.status <> 'cancelled' THEN
    SELECT business_id, kind, status, partner_id, is_credit_note INTO o FROM invoices WHERE id = NEW.credit_note_of;
    IF o IS NULL OR o.business_id <> NEW.business_id THEN
      RAISE EXCEPTION 'Fatura origjinale nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF o.is_credit_note OR o.kind <> NEW.kind OR o.partner_id <> NEW.partner_id THEN
      RAISE EXCEPTION 'Fatura kreditore duhet të jetë e të njëjtit lloj dhe partner si fatura origjinale' USING ERRCODE = 'check_violation';
    END IF;
    IF o.status <> 'issued' THEN
      RAISE EXCEPTION 'Fatura kreditore bëhet vetëm për një faturë të lëshuar' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.seq IS NOT NULL OR NEW.journal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Fatura krijohet si draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.business_id <> OLD.business_id OR NEW.kind <> OLD.kind
     OR NEW.is_credit_note <> OLD.is_credit_note OR NEW.credit_note_of IS DISTINCT FROM OLD.credit_note_of THEN
    RAISE EXCEPTION 'Biznesi, lloji dhe fatura origjinale nuk ndryshohen' USING ERRCODE = 'check_violation';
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
        RAISE EXCEPTION 'Fatura e fiskalizuar nuk anulohet; lësho faturë kreditore' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM invoices c WHERE c.credit_note_of = OLD.id AND c.status <> 'cancelled') THEN
        RAISE EXCEPTION 'Fatura ka fatura kreditore; anuloji ato së pari' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM payment_allocations a JOIN payments p ON p.id = a.payment_id
                  WHERE a.invoice_id = OLD.id AND p.status = 'posted') THEN
        RAISE EXCEPTION 'Fatura ka pagesa; anulo pagesat së pari' USING ERRCODE = 'check_violation';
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
      -- Dy seri pa boshllëqe për çdo vit: faturat (2026-00001) dhe faturat kreditore (KR-2026-00001).
      PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.business_id::text));
      NEW.seq_year := extract(year FROM NEW.issue_date)::int;
      SELECT COALESCE(max(seq), 0) + 1 INTO NEW.seq FROM invoices
       WHERE business_id = NEW.business_id AND kind = 'sale' AND is_credit_note = NEW.is_credit_note AND seq_year = NEW.seq_year;
      NEW.number := CASE WHEN NEW.is_credit_note THEN 'KR-' ELSE '' END
                    || NEW.seq_year::text || '-' || lpad(NEW.seq::text, 5, '0');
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

-- Totalet e faturës kreditore nuk e kalojnë faturën origjinale.
CREATE OR REPLACE FUNCTION invoices_check_totals() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n int; sn numeric; sv numeric; sg numeric; og numeric; cg numeric;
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
  IF NEW.is_credit_note AND NEW.status = 'issued' THEN
    SELECT gross_total INTO og FROM invoices WHERE id = NEW.credit_note_of;
    SELECT COALESCE(sum(gross_total), 0) INTO cg FROM invoices
     WHERE credit_note_of = NEW.credit_note_of AND status = 'issued';
    IF cg > og THEN
      RAISE EXCEPTION 'Faturat kreditore (%) e kalojnë faturën origjinale (%)', cg, og USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

-- ---------- Pagesat ----------

-- Pagesa postohet menjëherë; pas kësaj ndryshon vetëm anulimi. Nuk fshihet.
CREATE OR REPLACE FUNCTION payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Pagesa nuk fshihet; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' THEN
      RAISE EXCEPTION 'Pagesa krijohet e postuar' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM partners p WHERE p.id = NEW.partner_id AND p.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Partneri nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, type, is_postable, is_active INTO a FROM accounts WHERE id = NEW.money_account_id;
    IF a IS NULL OR a.business_id <> NEW.business_id OR a.type <> 'asset' OR NOT a.is_postable OR NOT a.is_active THEN
      RAISE EXCEPTION 'Llogaria e parasë duhet të jetë llogari aktive aseti (arka ose banka)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Pagesa e anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.kind, NEW.partner_id, NEW.date, NEW.amount, NEW.money_account_id, NEW.reference, NEW.notes, NEW.created_by)
     IS DISTINCT FROM
     (OLD.business_id, OLD.kind, OLD.partner_id, OLD.date, OLD.amount, OLD.money_account_id, OLD.reference, OLD.notes, OLD.created_by) THEN
    RAISE EXCEPTION 'Pagesa e postuar nuk ndryshohet; anuloje dhe regjistroje sërish' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.journal_entry_id IS NOT NULL AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id THEN
    RAISE EXCEPTION 'Regjistrimi i pagesës nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' THEN
    IF NEW.cancel_entry_id IS NULL THEN
      RAISE EXCEPTION 'Anulimi kërkon regjistrimin storno' USING ERRCODE = 'check_violation';
    END IF;
    NEW.cancelled_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payments_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_guard();
--> statement-breakpoint

-- Në trigger-in e shtyrë NEW është rreshti në kohën e ngjarjes; lexohet gjendja aktuale.
CREATE OR REPLACE FUNCTION payments_check_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  SELECT * INTO NEW FROM payments WHERE id = NEW.id;
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND status = 'posted' AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Pagesa duhet të ketë regjistrim kontabël të postuar' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND NOT EXISTS (
    SELECT 1 FROM journal_entries WHERE id = NEW.cancel_entry_id AND status = 'posted' AND reversal_of = NEW.journal_entry_id
  ) THEN
    RAISE EXCEPTION 'Anulimi i pagesës kërkon storno të postuar' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT COALESCE(sum(amount), 0) FROM payment_allocations WHERE payment_id = NEW.id) > NEW.amount THEN
    RAISE EXCEPTION 'Shuma e shpërndarë te faturat e kalon shumën e pagesës' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payments_posted_trg AFTER INSERT OR UPDATE ON payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payments_check_posted();
--> statement-breakpoint

-- Shpërndarja: e njëjta palë, faturë e lëshuar e llojit të duhur, pa e kaluar mbetjen e faturës.
CREATE OR REPLACE FUNCTION payment_allocations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE p record; i record; paid numeric; credited numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Shpërndarja e pagesës nuk ndryshohet; anulo pagesën' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, kind, status, partner_id INTO p FROM payments WHERE id = NEW.payment_id;
  SELECT business_id, kind, status, partner_id, is_credit_note, gross_total INTO i FROM invoices WHERE id = NEW.invoice_id;
  IF p IS NULL OR i IS NULL OR p.business_id <> NEW.business_id OR i.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Pagesa ose fatura nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF p.status <> 'posted' THEN
    RAISE EXCEPTION 'Pagesa është anuluar' USING ERRCODE = 'check_violation';
  END IF;
  IF i.status <> 'issued' OR i.is_credit_note THEN
    RAISE EXCEPTION 'Pagesa lidhet vetëm me fatura të lëshuara (jo kreditore)' USING ERRCODE = 'check_violation';
  END IF;
  IF (p.kind = 'receipt') <> (i.kind = 'sale') THEN
    RAISE EXCEPTION 'Arkëtimi lidhet me fatura shitjeje, pagesa me fatura blerjeje' USING ERRCODE = 'check_violation';
  END IF;
  IF p.partner_id <> i.partner_id THEN
    RAISE EXCEPTION 'Pagesa dhe fatura duhet të jenë të të njëjtit partner' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_paid:' || NEW.invoice_id::text));
  SELECT COALESCE(sum(a.amount), 0) INTO paid FROM payment_allocations a JOIN payments x ON x.id = a.payment_id
   WHERE a.invoice_id = NEW.invoice_id AND x.status = 'posted';
  SELECT COALESCE(sum(gross_total), 0) INTO credited FROM invoices WHERE credit_note_of = NEW.invoice_id AND status = 'issued';
  IF paid + NEW.amount > i.gross_total - credited THEN
    RAISE EXCEPTION 'Shuma e kalon mbetjen e faturës (%)', i.gross_total - credited - paid USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION payment_allocations_guard();
