-- Notat e kreditit (kthimet e shitjeve): RLS, numri pa boshllëqe, nota postohet me regjistrimin e saj
-- (burimi 'credit_note'), nuk kalon faturën origjinale, kompensimi me faturën dhe kthimi i mallit në magazinë.

GRANT SELECT, INSERT, UPDATE ON credit_notes, credit_note_lines TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['credit_notes', 'credit_note_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Llogaria e kthimeve për klientët (kur fatura ishte paguar) për bizneset ekzistuese.
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '2120', 'Detyrimet për kthime klientëve', 'liability', '2'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '2120');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint

-- 1) Nota: krijohet e lëshuar me numrin e radhës së vitit (NK-2026-0001), për një faturë shitjeje të lëshuar
--    të të njëjtit klient, jo para saj; nuk fshihet; ndryshon vetëm me anulim (storno e regjistrimit të saj).
CREATE OR REPLACE FUNCTION credit_notes_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; je record; yr text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Nota e kreditit nuk fshihet; anulohet' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'issued' OR NEW.reversal_entry_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Nota e kreditit krijohet e lëshuar' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, kind, status, opening, partner_id, issue_date INTO inv FROM invoices WHERE id = NEW.invoice_id;
    IF inv IS NULL OR inv.business_id <> NEW.business_id OR inv.kind <> 'sales' OR inv.status <> 'issued' OR inv.opening THEN
      RAISE EXCEPTION 'Nota e kreditit lëshohet vetëm për një faturë shitjeje të lëshuar' USING ERRCODE = 'check_violation';
    END IF;
    IF inv.partner_id <> NEW.partner_id THEN
      RAISE EXCEPTION 'Nota e kreditit i lëshohet blerësit të faturës' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.issue_date < inv.issue_date THEN
      RAISE EXCEPTION 'Nota e kreditit nuk mund të jetë para datës së faturës' USING ERRCODE = 'check_violation';
    END IF;
    IF btrim(NEW.reason) = '' THEN
      RAISE EXCEPTION 'Shëno arsyen e notës së kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.warehouse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.id = NEW.warehouse_id AND w.business_id = NEW.business_id) THEN
      RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
    END IF;
    SELECT business_id, source, date INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
    IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'credit_note' OR je.date <> NEW.issue_date THEN
      RAISE EXCEPTION 'Nota e kreditit postohet me regjistrimin e vet në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    -- Numri: seri e veçantë për vit, pa boshllëqe
    PERFORM pg_advisory_xact_lock(hashtext('credit_note_number:' || NEW.business_id::text));
    yr := to_char(NEW.issue_date, 'YYYY');
    SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM credit_notes
     WHERE business_id = NEW.business_id AND number LIKE 'NK-' || yr || '-%';
    NEW.number := 'NK-' || yr || '-' || lpad(NEW.sequence::text, 4, '0');
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Nota e anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.number, NEW.sequence, NEW.invoice_id, NEW.partner_id, NEW.issue_date, NEW.reason, NEW.return_goods,
            NEW.warehouse_id, NEW.subtotal, NEW.vat_total, NEW.total, NEW.applied, NEW.refund, NEW.journal_entry_id, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.number, OLD.sequence, OLD.invoice_id, OLD.partner_id, OLD.issue_date, OLD.reason, OLD.return_goods,
            OLD.warehouse_id, OLD.subtotal, OLD.vat_total, OLD.total, OLD.applied, OLD.refund, OLD.journal_entry_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Nota e kreditit nuk ndryshon; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, status, reversal_of, date INTO je FROM journal_entries WHERE id = NEW.reversal_entry_id;
  IF je IS NULL OR je.business_id <> NEW.business_id OR je.status <> 'posted' OR je.reversal_of IS DISTINCT FROM NEW.journal_entry_id
     OR je.date < NEW.issue_date THEN
    RAISE EXCEPTION 'Anulimi kërkon stornon e regjistrimit të notës' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER credit_notes_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION credit_notes_guard();
--> statement-breakpoint

-- 2) Rreshtat: vetëm bashkë me notën, nga rreshtat e faturës së saj, me llogarinë, TVSH-në, artikullin dhe
--    zbritjen e rreshtit origjinal, me çmim jo më të lartë; nuk ndryshojnë.
CREATE OR REPLACE FUNCTION credit_note_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n record; il record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Rreshtat e notës së kreditit nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  SELECT business_id, invoice_id, status, created_at INTO n FROM credit_notes WHERE id = NEW.credit_note_id;
  IF n IS NULL OR n.business_id <> NEW.business_id OR n.status <> 'issued' OR n.created_at <> now() THEN
    RAISE EXCEPTION 'Rreshtat shtohen vetëm bashkë me notën e kreditit' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO il FROM invoice_lines WHERE id = NEW.invoice_line_id;
  IF il IS NULL OR il.invoice_id <> n.invoice_id THEN
    RAISE EXCEPTION 'Rreshti nuk është nga fatura e notës' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.account_id <> il.account_id OR NEW.vat_rate <> il.vat_rate OR NEW.discount_percent <> il.discount_percent
     OR NEW.item_id IS DISTINCT FROM il.item_id OR NEW.unit_price > il.unit_price THEN
    RAISE EXCEPTION 'Rreshti i notës ndjek rreshtin e faturës (llogaria, TVSH, artikulli, zbritja; çmimi jo më i lartë)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER credit_note_lines_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON credit_note_lines
  FOR EACH ROW EXECUTE FUNCTION credit_note_lines_guard();
--> statement-breakpoint

-- 3) Në fund të transaksionit: shumat e rreshtave = koka; regjistrimi i postuar ul 1200 sa kompensimi dhe rrit 2120
--    sa kthimi; kompensimi është pagesë e faturës; notat nuk kalojnë vlerën (dhe sasinë e kthyer) të rreshtit origjinal;
--    malli i kthyer ka dokument magazine (dhe anulohet me notën).
CREATE OR REPLACE FUNCTION credit_notes_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c record; st entry_status; off numeric; r1200 numeric; r2120 numeric; bad record; has_items boolean;
BEGIN
  SELECT count(*) AS n, COALESCE(sum(net), 0) AS net, COALESCE(sum(vat), 0) AS vat, COALESCE(sum(total), 0) AS total,
         bool_or(item_id IS NOT NULL) AS items
    INTO c FROM credit_note_lines WHERE credit_note_id = NEW.id;
  IF c.n = 0 OR c.net <> NEW.subtotal OR c.vat <> NEW.vat_total OR c.total <> NEW.total THEN
    RAISE EXCEPTION 'Totalet e notës së kreditit nuk përputhen me rreshtat' USING ERRCODE = 'check_violation';
  END IF;
  has_items := COALESCE(c.items, false);

  SELECT status INTO st FROM journal_entries WHERE id = NEW.journal_entry_id;
  SELECT COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.code = '1200'), 0), COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.code = '2120'), 0)
    INTO r1200, r2120
    FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = NEW.journal_entry_id;
  IF st IS DISTINCT FROM 'posted' OR r1200 <> NEW.applied OR r2120 <> NEW.refund THEN
    RAISE EXCEPTION 'Regjistrimi i notës së kreditit nuk përputhet me kompensimin dhe kthimin' USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(sum(amount), 0) INTO off FROM invoice_payments WHERE credit_note_id = NEW.id;
  IF off <> (CASE WHEN NEW.status = 'issued' THEN NEW.applied ELSE 0 END) THEN
    RAISE EXCEPTION 'Kompensimi i notës me faturën nuk përputhet' USING ERRCODE = 'check_violation';
  END IF;

  SELECT il.line_no, il.net, il.quantity, x.net AS credited, x.qty AS returned INTO bad
    FROM invoice_lines il
    JOIN (SELECT l.invoice_line_id, sum(l.net) AS net, COALESCE(sum(l.quantity) FILTER (WHERE n.return_goods), 0) AS qty
            FROM credit_note_lines l JOIN credit_notes n ON n.id = l.credit_note_id
           WHERE n.invoice_id = NEW.invoice_id AND n.status = 'issued'
           GROUP BY l.invoice_line_id) x ON x.invoice_line_id = il.id
   WHERE x.net > il.net OR x.qty > il.quantity
   LIMIT 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Notat e kreditit për rreshtin % të faturës kalojnë vlerën ose sasinë e tij', bad.line_no USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.return_goods AND has_items AND NEW.status = 'issued'
     AND NOT EXISTS (SELECT 1 FROM stock_documents d WHERE d.credit_note_id = NEW.id AND d.status = 'posted') THEN
    RAISE EXCEPTION 'Malli i kthyer duhet të hyjë në magazinë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM stock_documents d WHERE d.credit_note_id = NEW.id AND d.status = 'posted') THEN
    RAISE EXCEPTION 'Nota e anuluar ka ende dokument magazine të postuar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER credit_notes_check_trg AFTER INSERT OR UPDATE ON credit_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION credit_notes_check();
--> statement-breakpoint

-- 4) Faturat me nota krediti të lëshuara nuk anulohen.
CREATE OR REPLACE FUNCTION invoices_no_cancel_with_credit_notes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled'
     AND EXISTS (SELECT 1 FROM credit_notes n WHERE n.invoice_id = NEW.id AND n.status = 'issued') THEN
    RAISE EXCEPTION 'Fatura ka nota krediti; anuloji ato para faturës' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoices_no_cancel_with_credit_notes_trg BEFORE UPDATE OF status ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_no_cancel_with_credit_notes();
--> statement-breakpoint

-- 5) Pagesat e faturës: nga banka, arka ose nota e kreditit e po asaj fature (kompensim).
CREATE OR REPLACE FUNCTION invoice_payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE inv record; src_business uuid; inflow boolean; doc_status cash_doc_status; paid numeric; cn record;
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT business_id, kind, status, total, number INTO inv FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NEW.credit_note_id IS NOT NULL THEN
    SELECT business_id, invoice_id, status INTO cn FROM credit_notes WHERE id = NEW.credit_note_id;
    IF cn IS NULL OR cn.invoice_id <> NEW.invoice_id OR cn.status <> 'issued' THEN
      RAISE EXCEPTION 'Nota e kreditit kompensohet vetëm me faturën e vet' USING ERRCODE = 'check_violation';
    END IF;
    src_business := cn.business_id;
    inflow := inv.kind = 'sales';
  ELSIF NEW.bank_transaction_id IS NOT NULL THEN
    SELECT business_id, amount > 0 INTO src_business, inflow FROM bank_transactions WHERE id = NEW.bank_transaction_id;
  ELSE
    SELECT business_id, kind = 'receipt', status INTO src_business, inflow, doc_status FROM cash_documents WHERE id = NEW.cash_document_id;
    IF doc_status IS DISTINCT FROM 'posted' THEN
      RAISE EXCEPTION 'Mandati i anuluar nuk paguan fatura' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF inv IS NULL OR src_business IS NULL OR inv.business_id <> NEW.business_id OR src_business <> NEW.business_id THEN
    RAISE EXCEPTION 'Fatura ose pagesa nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.status <> 'issued' THEN
    RAISE EXCEPTION 'Paguhen vetëm faturat e lëshuara' USING ERRCODE = 'check_violation';
  END IF;
  IF (inv.kind = 'sales') <> inflow THEN
    RAISE EXCEPTION 'Faturat e shitjes paguhen me hyrje, të blerjes me dalje' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO paid FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND id <> NEW.id;
  IF paid + NEW.amount > inv.total THEN
    RAISE EXCEPTION 'Pagesat e faturës nr. % kalojnë totalin e saj', inv.number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- 6) Dokumenti i magazinës: shitja dhe blerja nga fatura, arka fiskale nga kuponi, kthimi nga nota e kreditit.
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
    IF (NEW.kind IN ('sale', 'purchase')) <> (NEW.invoice_id IS NOT NULL) OR (NEW.kind = 'pos') <> (NEW.coupon_id IS NOT NULL)
       OR (NEW.kind = 'sale_return') <> (NEW.credit_note_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Shitja dhe blerja vijnë nga fatura, arka fiskale nga kuponi, kthimi nga nota e kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id AND i.status = 'issued'
        AND i.issue_date = NEW.date AND i.kind = CASE WHEN NEW.kind = 'sale' THEN 'sales'::invoice_kind ELSE 'purchase'::invoice_kind END) THEN
      RAISE EXCEPTION 'Dokumenti i referohet një fature të lëshuar në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.credit_note_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM credit_notes n WHERE n.id = NEW.credit_note_id AND n.business_id = NEW.business_id AND n.status = 'issued'
        AND n.return_goods AND n.issue_date = NEW.date) THEN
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
