-- Keep the historical issuer and the cancellation reason separate from the ATK payload.
ALTER TABLE fiscal_coupons ADD COLUMN receipt_header jsonb, ADD COLUMN cancellation_reason text;
--> statement-breakpoint
CREATE INDEX fiscal_receipt_day_idx ON fiscal_coupons (business_id,device_id,date,coupon_no);
--> statement-breakpoint
CREATE INDEX fiscal_receipt_print_idx ON audit_log (business_id,entity_id) WHERE entity='fiscal_coupon' AND action='print_requested';
--> statement-breakpoint
CREATE FUNCTION fiscal_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW.type = 'cancel' AND coalesce(length(btrim(NEW.cancellation_reason)),0) NOT BETWEEN 1 AND 240)
       OR (NEW.type <> 'cancel' AND NEW.cancellation_reason IS NOT NULL) THEN
      RAISE EXCEPTION 'Kontrollo arsyen e anulimit' USING ERRCODE='check_violation';
    END IF;
  ELSIF (NEW.receipt_header, NEW.cancellation_reason) IS DISTINCT FROM (OLD.receipt_header, OLD.cancellation_reason) THEN
    RAISE EXCEPTION 'Të dhënat e kuponit nuk ndryshohen' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER fiscal_receipt_guard BEFORE INSERT OR UPDATE ON fiscal_coupons
FOR EACH ROW EXECUTE FUNCTION fiscal_receipt_guard();
