-- Gjendja fillestare: RLS, faturat hapëse dhe rregullat e postimit.

GRANT SELECT, INSERT, UPDATE, DELETE ON opening_balances TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE opening_balances ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE opening_balances FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY opening_balances_tenant ON opening_balances
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

-- Faturat: si në 0003, plus faturat hapëse (opening): pa rreshta, me numrin e vjetër,
-- të lidhura me regjistrimin e gjendjes fillestare.
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n int; sn numeric; sv numeric; st numeric;
  je record;
  m text[];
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
    IF NEW.opening IS DISTINCT FROM OLD.opening THEN
      RAISE EXCEPTION 'Fatura nuk bëhet hapëse pasi krijohet' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'cancelled' THEN
      RAISE EXCEPTION 'Fatura e anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'issued' THEN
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
      SELECT business_id, status, source INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;

      IF NEW.opening THEN
        -- Fatura hapëse: vetëm shuma e papaguar; TVSH është deklaruar para fillimit.
        IF n > 0 OR NEW.total <= 0 OR NEW.vat_total <> 0 OR NEW.subtotal <> NEW.total THEN
          RAISE EXCEPTION 'Fatura hapëse ka vetëm shumën e papaguar, pa rreshta' USING ERRCODE = 'check_violation';
        END IF;
        IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'opening' THEN
          RAISE EXCEPTION 'Fatura hapëse lëshohet vetëm me gjendjen fillestare' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
          RAISE EXCEPTION 'Shëno numrin e faturës' USING ERRCODE = 'check_violation';
        END IF;
        NEW.sequence := NULL;
        IF NEW.kind = 'sales' THEN
          -- Numri i vjetër 2026-0050 në vitin e faturës: numërimi i ri vazhdon pas tij.
          PERFORM pg_advisory_xact_lock(hashtext('invoice_number:' || NEW.business_id::text));
          m := regexp_match(btrim(NEW.number), '^(\d{4})-(\d{1,9})$');
          IF m IS NOT NULL AND m[1]::int = extract(year FROM NEW.issue_date)::int THEN
            NEW.sequence := m[2]::int;
          END IF;
        END IF;
        NEW.issued_at := now();
        RETURN NEW;
      END IF;

      IF n = 0 THEN
        RAISE EXCEPTION 'Fatura nuk ka rreshta' USING ERRCODE = 'check_violation';
      END IF;
      IF sn <> NEW.subtotal OR sv <> NEW.vat_total OR st <> NEW.total OR NEW.total <= 0 THEN
        RAISE EXCEPTION 'Totalet e faturës nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
      END IF;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'invoice' THEN
        RAISE EXCEPTION 'Fatura lëshohet vetëm me regjistrimin e saj kontabël' USING ERRCODE = 'check_violation';
      END IF;

      IF NEW.kind = 'sales' THEN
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

    IF NEW.kind = 'sales' AND NOT NEW.opening THEN
      NEW.number := NULL;
      NEW.sequence := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'sales' AND NOT NEW.opening THEN
    NEW.number := NULL;
    NEW.sequence := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- Në fund të transaksionit: fatura e zakonshme ka regjistrimin me totalin e saj;
-- faturat hapëse bashkë = saldo e 1200 (shitje) ose 2100 (blerje) në regjistrimin fillestar.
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
    IF d <> NEW.total THEN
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

-- Gjendja fillestare: e postuara ka regjistrimin e saj dhe nuk ndryshon;
-- kthehet në draft vetëm pasi regjistrimi stornohet.
CREATE OR REPLACE FUNCTION opening_balances_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' THEN
      RAISE EXCEPTION 'Gjendja fillestare e postuar nuk fshihet' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' AND (NEW.status <> 'draft' OR NEW.journal_entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Gjendja fillestare krijohet si draft' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'posted' AND NEW.status = 'posted' THEN
      RAISE EXCEPTION 'Gjendja fillestare e postuar nuk ndryshon; rihape për ndryshim' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'posted' AND NEW.status = 'draft' THEN
      IF NEW.journal_entry_id IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = OLD.journal_entry_id AND r.status = 'posted') THEN
        RAISE EXCEPTION 'Gjendja fillestare rihapet vetëm me stornon e regjistrimit të saj' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW.status = 'draft' AND NEW.journal_entry_id IS NOT NULL THEN
    RAISE EXCEPTION 'Drafti nuk ka regjistrim kontabël' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'posted' THEN
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'opening' OR je.date <> NEW.date THEN
      RAISE EXCEPTION 'Gjendja fillestare postohet vetëm me regjistrimin e saj' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER opening_balances_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON opening_balances
  FOR EACH ROW EXECUTE FUNCTION opening_balances_guard();
--> statement-breakpoint

-- Në fund të transaksionit: regjistrimi i gjendjes fillestare është i postuar,
-- dhe saldot e 1200 / 2100 janë sa faturat hapëse (edhe kur nuk ka asnjë faturë).
CREATE OR REPLACE FUNCTION opening_balances_check_posted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE k text; ctl numeric; inv numeric;
BEGIN
  IF NEW.status <> 'posted' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND status = 'posted') THEN
    RAISE EXCEPTION 'Regjistrimi i gjendjes fillestare nuk është postuar' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH k IN ARRAY ARRAY['sales', 'purchase'] LOOP
    SELECT COALESCE(sum(CASE WHEN k = 'sales' THEN l.debit - l.credit ELSE l.credit - l.debit END), 0) INTO ctl
      FROM journal_lines l JOIN accounts a ON a.id = l.account_id
     WHERE l.entry_id = NEW.journal_entry_id AND a.code = CASE WHEN k = 'sales' THEN '1200' ELSE '2100' END;
    SELECT COALESCE(sum(total), 0) INTO inv FROM invoices
     WHERE journal_entry_id = NEW.journal_entry_id AND kind::text = k AND opening AND status = 'issued';
    IF ctl <> inv THEN
      RAISE EXCEPTION 'Saldo fillestare e % (%) duhet të jetë sa faturat e papaguara (%)',
        CASE WHEN k = 'sales' THEN '1200' ELSE '2100' END, ctl, inv USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER opening_balances_posted_trg AFTER INSERT OR UPDATE ON opening_balances
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION opening_balances_check_posted();
