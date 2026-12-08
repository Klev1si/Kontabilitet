-- Kthimet në arkën fiskale (kupon i llojit Return te ATK): i referohen një kuponi shitjeje,
-- kthejnë rreshta të tij (jo më shumë se sa u shitën), e ulin TVSH-në dhe të hyrat dhe e kthejnë mallin në magazinë.

-- 1) Kuponi: kthimi i referohet një shitjeje të pranuar e të paanuluar; shitja me kthime nuk anulohet më.
CREATE OR REPLACE FUNCTION fiscal_coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ref record; e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk fshihet; anulohet me kupon anulimi' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.business_id, NEW.device_id, NEW.coupon_no, NEW.type, NEW.reference_id, NEW.environment, NEW.verification_no,
        NEW.issued_at, NEW.date, NEW.operator, NEW.total, NEW.total_tax, NEW.total_no_tax, NEW.tax_groups, NEW.payments,
        NEW.details_b64, NEW.signature, NEW.qr_code, NEW.journal_entry_id, NEW.created_by)
       IS DISTINCT FROM
       (OLD.business_id, OLD.device_id, OLD.coupon_no, OLD.type, OLD.reference_id, OLD.environment, OLD.verification_no,
        OLD.issued_at, OLD.date, OLD.operator, OLD.total, OLD.total_tax, OLD.total_no_tax, OLD.tax_groups, OLD.payments,
        OLD.details_b64, OLD.signature, OLD.qr_code, OLD.journal_entry_id, OLD.created_by) THEN
      RAISE EXCEPTION 'Kuponi fiskal nuk ndryshohet' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Kuponi i dërguar ose i refuzuar nuk ndryshon gjendje' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO e FROM journal_entries WHERE id = NEW.journal_entry_id;
  IF e IS NULL OR e.business_id <> NEW.business_id OR e.status <> 'posted' OR e.date <> NEW.date
     OR NOT (e.source = 'fiscal' OR (NEW.type = 'cancel' AND e.source = 'reversal')) THEN
    RAISE EXCEPTION 'Kuponi kërkon regjistrimin e vet kontabël të postuar në datën e kuponit' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fiscal_devices d WHERE d.id = NEW.device_id AND d.business_id = NEW.business_id
                 AND d.active AND d.environment = NEW.environment) THEN
    RAISE EXCEPTION 'Pajisja nuk është aktive në këtë mjedis' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.type = 'cancel' THEN
    SELECT * INTO ref FROM fiscal_coupons WHERE id = NEW.reference_id;
    IF ref IS NULL OR ref.business_id <> NEW.business_id OR ref.type <> 'sale' OR ref.environment <> NEW.environment
       OR ref.total <> NEW.total THEN
      RAISE EXCEPTION 'Anulimi i referohet një kuponi shitjeje me të njëjtin total' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fiscal_coupons r WHERE r.reference_id = NEW.reference_id AND r.type = 'return') THEN
      RAISE EXCEPTION 'Kuponi me kthime nuk anulohet; kthe artikujt e mbetur me kupon kthimi' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.type = 'return' THEN
    SELECT * INTO ref FROM fiscal_coupons WHERE id = NEW.reference_id;
    IF ref IS NULL OR ref.business_id <> NEW.business_id OR ref.type <> 'sale' OR ref.environment <> NEW.environment
       OR ref.status = 'rejected' OR ref.date > NEW.date OR NEW.total > ref.total THEN
      RAISE EXCEPTION 'Kthimi i referohet një kuponi shitjeje të pranuar, të lëshuar më parë' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fiscal_coupons x WHERE x.reference_id = NEW.reference_id AND x.type = 'cancel') THEN
      RAISE EXCEPTION 'Kuponi i anuluar nuk ka kthime' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 2) Artikujt e kthimit i referohen rreshtave të shitjes me të njëjtin artikull, çmim dhe TVSH.
CREATE OR REPLACE FUNCTION fiscal_coupon_items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c record; s record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Artikujt e kuponit fiskal nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  SELECT type, reference_id, created_at INTO c FROM fiscal_coupons WHERE id = NEW.coupon_id AND business_id = NEW.business_id;
  IF c IS NULL OR c.created_at <> now() THEN
    RAISE EXCEPTION 'Artikujt shtohen vetëm bashkë me kuponin' USING ERRCODE = 'check_violation';
  END IF;
  IF (c.type = 'return') <> (NEW.source_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Artikujt e kthimit i referohen rreshtave të kuponit të shitjes' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.source_item_id IS NOT NULL THEN
    SELECT * INTO s FROM fiscal_coupon_items WHERE id = NEW.source_item_id;
    IF s IS NULL OR s.coupon_id <> c.reference_id OR s.tax <> NEW.tax OR s.unit_price <> NEW.unit_price
       OR s.item_id IS DISTINCT FROM NEW.item_id THEN
      RAISE EXCEPTION 'Rreshti i kthimit ka të njëjtin artikull, çmim dhe TVSH si rreshti i shitjes' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 3) Në fund të transaksionit: totali = artikujt; kthimet gjithsej nuk e kalojnë sasinë dhe vlerën e rreshtit të shitur;
--    kthimi i mallit të stokut ka dokumentin e vet të magazinës.
CREATE OR REPLACE FUNCTION fiscal_coupons_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s numeric; n int;
BEGIN
  SELECT COALESCE(sum(total), 0), count(*) INTO s, n FROM fiscal_coupon_items WHERE coupon_id = NEW.id;
  IF n = 0 OR s <> NEW.total THEN
    RAISE EXCEPTION 'Totali i kuponit (%) nuk përputhet me artikujt (%)', NEW.total, s USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.type = 'return' THEN
    IF EXISTS (
      SELECT 1 FROM fiscal_coupon_items o
        JOIN (SELECT r.source_item_id, sum(r.quantity) AS q, sum(r.total) AS t FROM fiscal_coupon_items r
               WHERE r.source_item_id IN (SELECT source_item_id FROM fiscal_coupon_items WHERE coupon_id = NEW.id)
               GROUP BY r.source_item_id) x ON x.source_item_id = o.id
       WHERE x.q > o.quantity OR x.t > o.total) THEN
      RAISE EXCEPTION 'Kthehet më shumë se sa u shit me kuponin' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fiscal_coupon_items WHERE coupon_id = NEW.id AND item_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM stock_documents d WHERE d.coupon_id = NEW.id AND d.kind = 'pos_return') THEN
      RAISE EXCEPTION 'Kthimi i artikujve të stokut kërkon dokumentin e magazinës' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint

-- 4) Dokumenti i magazinës: "pos" nga kuponi i shitjes, "pos_return" nga kuponi i kthimit.
CREATE OR REPLACE FUNCTION stock_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE je record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dokumenti i magazinës nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' OR NEW.reversal_entry_id IS NOT NULL OR NEW.cancel_date IS NOT NULL THEN
      RAISE EXCEPTION 'Dokumenti i magazinës krijohet i postuar' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.id = NEW.warehouse_id AND w.business_id = NEW.business_id)
       OR (NEW.to_warehouse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.id = NEW.to_warehouse_id AND w.business_id = NEW.business_id)) THEN
      RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.journal_entry_id IS NOT NULL THEN
      SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'inventory' OR je.date <> NEW.date THEN
        RAISE EXCEPTION 'Dokumenti postohet me regjistrimin e vet në të njëjtën datë' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF (NEW.kind IN ('sale', 'purchase')) <> (NEW.invoice_id IS NOT NULL) OR (NEW.kind IN ('pos', 'pos_return')) <> (NEW.coupon_id IS NOT NULL)
       OR (NEW.kind IN ('sale_return', 'purchase_return')) <> (NEW.credit_note_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Shitja dhe blerja vijnë nga fatura, arka fiskale nga kuponi, kthimi nga nota e kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id AND i.status = 'issued'
        AND i.issue_date = NEW.date AND i.kind = CASE WHEN NEW.kind = 'sale' THEN 'sales'::invoice_kind ELSE 'purchase'::invoice_kind END) THEN
      RAISE EXCEPTION 'Dokumenti i referohet një fature të lëshuar në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.coupon_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM fiscal_coupons f WHERE f.id = NEW.coupon_id AND f.business_id = NEW.business_id AND f.date = NEW.date
        AND f.type::text = (CASE WHEN NEW.kind = 'pos' THEN 'sale' ELSE 'return' END)) THEN
      RAISE EXCEPTION 'Dokumenti i referohet një kuponi fiskal (shitje ose kthim) në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.credit_note_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM credit_notes n WHERE n.id = NEW.credit_note_id AND n.business_id = NEW.business_id AND n.status = 'issued'
        AND n.return_goods AND n.issue_date = NEW.date
        AND n.kind = CASE WHEN NEW.kind = 'sale_return' THEN 'sales'::invoice_kind ELSE 'purchase'::invoice_kind END) THEN
      RAISE EXCEPTION 'Kthimi i referohet një note krediti me kthim malli në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Dokumenti i anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.cancel_date IS NULL OR NEW.cancel_date < OLD.date
     OR (OLD.journal_entry_id IS NULL) <> (NEW.reversal_entry_id IS NULL)
     OR ROW(NEW.business_id, NEW.kind, NEW.number, NEW.date, NEW.warehouse_id, NEW.to_warehouse_id, NEW.description,
            NEW.counterpart_account_id, NEW.invoice_id, NEW.coupon_id, NEW.credit_note_id, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.kind, OLD.number, OLD.date, OLD.warehouse_id, OLD.to_warehouse_id, OLD.description,
            OLD.counterpart_account_id, OLD.invoice_id, OLD.coupon_id, OLD.credit_note_id, OLD.journal_entry_id, OLD.created_by) THEN
    RAISE EXCEPTION 'Dokumenti i magazinës nuk ndryshon; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.reversal_entry_id IS NOT NULL THEN
    SELECT business_id, status, reversal_of, date INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
    IF je IS NULL OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id OR je.date <> NEW.cancel_date THEN
      RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të dokumentit' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
