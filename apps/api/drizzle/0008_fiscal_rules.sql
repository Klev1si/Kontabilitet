-- SEF i Kontabilist-it: RLS, kuponët fiskalë të pandryshueshëm (WORM), numërimi i kuponëve
-- dhe anulimi i faturës së fiskalizuar vetëm me kupon anulimi.

GRANT SELECT, INSERT, UPDATE, DELETE ON fiscal_devices, fiscal_coupons, fiscal_events TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_devices', 'fiscal_coupons', 'fiscal_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Procesi që ridërgon kuponët në pritje sheh vetëm listën e tyre (pa përmbajtje) për të gjitha bizneset;
-- dërgimi bëhet pastaj brenda kontekstit të biznesit.
CREATE POLICY fiscal_coupons_worker ON fiscal_coupons FOR SELECT
  USING (current_setting('app.fiscal_worker', true) = 'on');
--> statement-breakpoint

-- Pajisja: biznesi nuk ndryshon dhe pajisja nuk fshihet pasi ka kuponë.
CREATE OR REPLACE FUNCTION fiscal_devices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM fiscal_coupons WHERE device_id = OLD.id) THEN
      RAISE EXCEPTION 'Pajisja fiskale me kuponë nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id <> OLD.business_id THEN
      RAISE EXCEPTION 'Biznesi i pajisjes nuk ndryshon' USING ERRCODE = 'check_violation';
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_devices_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_devices
  FOR EACH ROW EXECUTE FUNCTION fiscal_devices_guard();
--> statement-breakpoint

-- Kuponi: numër rendor pa boshllëqe për biznesin, përmbajtje e pandryshueshme, pa fshirje.
CREATE OR REPLACE FUNCTION fiscal_coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE expected int; inv record; ref record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk fshihet' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtext('fiscal_coupon_no:' || NEW.business_id::text));
    SELECT COALESCE(max(coupon_no), 0) + 1 INTO expected FROM fiscal_coupons WHERE business_id = NEW.business_id;
    IF NEW.coupon_no IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'Numri i kuponit duhet të jetë % (pa boshllëqe)', expected USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'pending' OR NEW.transaction_no IS NOT NULL OR NEW.attempts <> 0 THEN
      RAISE EXCEPTION 'Kuponi krijohet në pritje' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM fiscal_devices d WHERE d.id = NEW.device_id AND d.business_id = NEW.business_id AND d.onboarded_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Pajisja fiskale nuk është regjistruar te ATK-ja' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, kind, status, is_credit_note, credit_note_of INTO inv FROM invoices WHERE id = NEW.invoice_id;
    IF inv IS NULL OR inv.business_id <> NEW.business_id OR inv.kind <> 'sale' THEN
      RAISE EXCEPTION 'Kuponi i përket një fature shitjeje të këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.type = 'sale' AND inv.is_credit_note OR NEW.type = 'return' AND NOT inv.is_credit_note THEN
      RAISE EXCEPTION 'Kuponi i kthimit lidhet me faturë kreditore, ai i shitjes me faturë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.type <> 'sale' THEN
      SELECT invoice_id INTO ref FROM fiscal_coupons
       WHERE business_id = NEW.business_id AND coupon_no = NEW.reference_coupon_no AND type = 'sale';
      IF ref IS NULL OR ref.invoice_id <> (CASE WHEN NEW.type = 'cancel' THEN NEW.invoice_id ELSE inv.credit_note_of END) THEN
        RAISE EXCEPTION 'Anulimi/kthimi duhet t''i referohet kuponit të shitjes së faturës origjinale' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: ndryshon vetëm gjendja e dërgimit.
  IF (NEW.business_id, NEW.device_id, NEW.invoice_id, NEW.coupon_no, NEW.type, NEW.reference_coupon_no, NEW.verification_no,
      NEW.env, NEW.issued_at, NEW.details, NEW.signature, NEW.qr_code, NEW.reason, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.business_id, OLD.device_id, OLD.invoice_id, OLD.coupon_no, OLD.type, OLD.reference_coupon_no, OLD.verification_no,
      OLD.env, OLD.issued_at, OLD.details, OLD.signature, OLD.qr_code, OLD.reason, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'sent' AND NEW.status <> 'sent' OR OLD.status = 'sent' AND NEW.transaction_no IS DISTINCT FROM OLD.transaction_no THEN
    RAISE EXCEPTION 'Kuponi i fiskalizuar nuk ndryshon gjendje' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'sent' AND NEW.transaction_no IS NULL THEN
    RAISE EXCEPTION 'Kuponi i fiskalizuar kërkon numrin e transaksionit nga ATK-ja' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_coupons_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON fiscal_coupons
  FOR EACH ROW EXECUTE FUNCTION fiscal_coupons_guard();
--> statement-breakpoint

-- Ngjarjet teknike vetëm shtohen.
CREATE OR REPLACE FUNCTION fiscal_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ngjarjet e fiskalizimit nuk ndryshohen dhe nuk fshihen' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_events_append_only_trg BEFORE UPDATE OR DELETE ON fiscal_events
  FOR EACH ROW EXECUTE FUNCTION fiscal_events_append_only();
--> statement-breakpoint

-- Faturat: mënyra e pagesës nuk ndryshon pas lëshimit; anulimi i faturës me kupon kërkon kupon anulimi.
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
        NEW.net_total, NEW.vat_total, NEW.gross_total, NEW.journal_entry_id, NEW.created_by, NEW.issued_at, NEW.payment_method)
       IS DISTINCT FROM
       (OLD.number, OLD.seq_year, OLD.seq, OLD.partner_id, OLD.issue_date, OLD.due_date, OLD.currency, OLD.notes,
        OLD.net_total, OLD.vat_total, OLD.gross_total, OLD.journal_entry_id, OLD.created_by, OLD.issued_at, OLD.payment_method) THEN
      RAISE EXCEPTION 'Fatura e lëshuar nuk mund të ndryshohet; anuloje dhe bëj një të re' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'draft' THEN
      RAISE EXCEPTION 'Fatura e lëshuar nuk kthehet në draft' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelled' THEN
      -- Fatura me kupon fiskal anulohet vetëm me kupon anulimi (CANCEL) që i referohet kuponit të shitjes.
      IF EXISTS (SELECT 1 FROM fiscal_coupons WHERE invoice_id = OLD.id AND type IN ('sale', 'return'))
         AND NOT EXISTS (SELECT 1 FROM fiscal_coupons WHERE invoice_id = OLD.id AND type = 'cancel') THEN
        RAISE EXCEPTION 'Fatura me kupon fiskal anulohet vetëm me kupon anulimi' USING ERRCODE = 'check_violation';
      END IF;
      IF OLD.fiscal_status = 'fiscalized' AND NOT EXISTS (SELECT 1 FROM fiscal_coupons WHERE invoice_id = OLD.id AND type = 'cancel') THEN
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

