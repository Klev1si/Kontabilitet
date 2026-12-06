-- Zbritjet në kupon (TotalDiscount te ATK) dhe dërgimi automatik i kuponëve në pritje.

-- 1) Zbritja gjithsej është pjesë e kuponit të nënshkruar: nuk ndryshon pas krijimit.
CREATE OR REPLACE FUNCTION fiscal_coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ref record; e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Kuponi fiskal nuk fshihet; anulohet me kupon anulimi' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.business_id, NEW.device_id, NEW.coupon_no, NEW.type, NEW.reference_id, NEW.environment, NEW.verification_no,
        NEW.issued_at, NEW.date, NEW.operator, NEW.total, NEW.total_tax, NEW.total_no_tax, NEW.total_discount, NEW.tax_groups, NEW.payments,
        NEW.details_b64, NEW.signature, NEW.qr_code, NEW.journal_entry_id, NEW.created_by)
       IS DISTINCT FROM
       (OLD.business_id, OLD.device_id, OLD.coupon_no, OLD.type, OLD.reference_id, OLD.environment, OLD.verification_no,
        OLD.issued_at, OLD.date, OLD.operator, OLD.total, OLD.total_tax, OLD.total_no_tax, OLD.total_discount, OLD.tax_groups, OLD.payments,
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

-- 2) Rreshti i kthimit ka edhe të njëjtën përqindje zbritjeje si rreshti i shitjes.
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
       OR s.item_id IS DISTINCT FROM NEW.item_id OR s.discount_percent <> NEW.discount_percent THEN
      RAISE EXCEPTION 'Rreshti i kthimit ka të njëjtin artikull, çmim, zbritje dhe TVSH si rreshti i shitjes' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 3) Zbritja gjithsej = shuma e zbritjeve të rreshtave.
CREATE OR REPLACE FUNCTION fiscal_coupons_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s numeric; d numeric; n int;
BEGIN
  SELECT COALESCE(sum(total), 0), COALESCE(sum(discount), 0), count(*) INTO s, d, n FROM fiscal_coupon_items WHERE coupon_id = NEW.id;
  IF n = 0 OR s <> NEW.total THEN
    RAISE EXCEPTION 'Totali i kuponit (%) nuk përputhet me artikujt (%)', NEW.total, s USING ERRCODE = 'check_violation';
  END IF;
  IF d <> NEW.total_discount THEN
    RAISE EXCEPTION 'Zbritja e kuponit (%) nuk përputhet me zbritjet e artikujve (%)', NEW.total_discount, d USING ERRCODE = 'check_violation';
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

-- 4) Puna në sfond: bizneset me kuponë në pritje në mjedisin e tyre aktual dhe një përdorues (pronari/administratori i zyrës)
--    në emër të të cilit dërgohen. Vetëm lexim; dërgimi bëhet me RLS si zakonisht.
CREATE OR REPLACE FUNCTION app_fiscal_pending_businesses() RETURNS TABLE (business_id uuid, acting_user uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id,
         (SELECT fm.user_id FROM firm_members fm WHERE fm.firm_id = b.firm_id AND fm.role IN ('owner', 'admin')
           ORDER BY (fm.role = 'owner') DESC, fm.created_at LIMIT 1)
    FROM businesses b
   WHERE EXISTS (SELECT 1 FROM fiscal_coupons c WHERE c.business_id = b.id AND c.status = 'pending')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_fiscal_pending_businesses() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_fiscal_pending_businesses() TO kontabilist_app;
