-- Ruaj rregullat e 0009 për postimin, anulimin dhe faturat hapëse.
-- Indeksi invoices_sales_number_uq rezervon edhe numrat e drafteve të importuara.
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
        IF OLD.number IS NOT NULL THEN
          -- Fatura e lëshuar jashtë programit ruan numrin e rezervuar në draft.
          NEW.number := OLD.number;
          NEW.sequence := NULL;
        ELSE
          SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM invoices
           WHERE business_id = NEW.business_id AND kind = 'sales'
             AND extract(year FROM issue_date) = extract(year FROM NEW.issue_date) AND sequence IS NOT NULL;
          LOOP
            NEW.number := extract(year FROM NEW.issue_date)::int::text || '-' ||
              lpad(NEW.sequence::text, greatest(4, length(NEW.sequence::text)), '0');
            EXIT WHEN NOT EXISTS (SELECT 1 FROM invoices i
              WHERE i.business_id = NEW.business_id AND i.kind = 'sales' AND i.number = NEW.number
                AND NOT (i.opening AND i.status = 'cancelled'));
            NEW.sequence := NEW.sequence + 1;
          END LOOP;
        END IF;
      ELSIF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
        RAISE EXCEPTION 'Shëno numrin e faturës së furnitorit' USING ERRCODE = 'check_violation';
      END IF;
      NEW.issued_at := now();
      RETURN NEW;
    END IF;

    IF NEW.kind = 'sales' AND NOT NEW.opening THEN
      NEW.number := nullif(btrim(NEW.number), '');
      NEW.sequence := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'sales' AND NOT NEW.opening THEN
    NEW.number := nullif(btrim(NEW.number), '');
    NEW.sequence := NULL;
  END IF;
  RETURN NEW;
END $$;
