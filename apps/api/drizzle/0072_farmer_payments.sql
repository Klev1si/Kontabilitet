-- A single allocation settles gross. Reversing its parent reverses the tax too.
ALTER TABLE invoice_payments ADD COLUMN farmer_tax numeric(18,2),
  ADD CONSTRAINT farmer_tax_ck CHECK (farmer_tax IS NULL OR
    (NOT withholding AND credit_note_id IS NULL AND farmer_tax = round(amount * 0.03, 2)));
--> statement-breakpoint
CREATE INDEX farmer_payment_period_idx ON invoice_payments (business_id, date) WHERE farmer_tax IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION farmer_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.farmer_tax IS NOT NULL THEN
    RAISE EXCEPTION 'Anulo pagesën para ndryshimit të tatimit' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.farmer_tax IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM invoices i JOIN partners pt ON pt.id = i.partner_id
      JOIN businesses b ON b.id = i.business_id
    WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id
      AND pt.business_id = i.business_id AND b.legal_form = 'bi'
      AND i.kind = 'purchase' AND i.status = 'issued' AND NOT i.opening
      AND i.wht_category IS NULL AND i.vat_total = 0 AND i.issue_date <= NEW.date
      AND pt.farmer_type = 'individual' AND pt.country = 'XK' AND pt.nui IS NULL AND pt.vat_number IS NULL
  ) THEN
    RAISE EXCEPTION 'Pagesa nuk plotëson kushtet për tatimin e fermerit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER farmer_payment_guard_trg BEFORE INSERT OR UPDATE ON invoice_payments
  FOR EACH ROW EXECUTE FUNCTION farmer_payment_guard();
--> statement-breakpoint
ALTER TABLE cash_documents ADD COLUMN farmer_request_id uuid;
--> statement-breakpoint
CREATE UNIQUE INDEX farmer_request_uq ON cash_documents (business_id, farmer_request_id) WHERE farmer_request_id IS NOT NULL;
