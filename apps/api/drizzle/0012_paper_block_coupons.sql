ALTER TABLE "invoices" ADD COLUMN "paper_coupon_no" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "paper_sold_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_paper_coupon_uq" ON "invoices" USING btree ("business_id","paper_coupon_no") WHERE "invoices"."paper_coupon_no" is not null;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paper_ck" CHECK (("invoices"."paper_coupon_no" is null) = ("invoices"."paper_sold_at" is null) and ("invoices"."paper_coupon_no" is null or ("invoices"."kind" = 'sale' and not "invoices"."is_credit_note")));
--> statement-breakpoint
-- Fusha e kuponit letër bëhet e pandryshueshme pas lëshimit.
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

  -- Kuponi letër: koha e shitjes nuk është në të ardhmen.
  IF NEW.paper_sold_at IS NOT NULL AND NEW.paper_sold_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Koha e kuponit letër nuk mund të jetë në të ardhmen' USING ERRCODE = 'check_violation';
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
        NEW.net_total, NEW.vat_total, NEW.gross_total, NEW.journal_entry_id, NEW.created_by, NEW.issued_at, NEW.payment_method,
        NEW.paper_coupon_no, NEW.paper_sold_at)
       IS DISTINCT FROM
       (OLD.number, OLD.seq_year, OLD.seq, OLD.partner_id, OLD.issue_date, OLD.due_date, OLD.currency, OLD.notes,
        OLD.net_total, OLD.vat_total, OLD.gross_total, OLD.journal_entry_id, OLD.created_by, OLD.issued_at, OLD.payment_method,
        OLD.paper_coupon_no, OLD.paper_sold_at) THEN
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
