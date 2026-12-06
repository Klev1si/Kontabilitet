-- Notat e kreditit nga furnitorët: e njëjta tabelë me llojin 'purchase' (numri i furnitorit), kompensimi me 2100,
-- pjesa e paguar më parë në 1210 (furnitori na detyrohet), malli që i kthehet furnitorit del nga magazina.

DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    INSERT INTO accounts (business_id, code, name, type, parent_code)
    SELECT b.id, '1210', 'Të arkëtueshme nga furnitorët për kthime', 'asset', '1'
     WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE business_id = b.id AND code = '1210');
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint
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
    IF inv IS NULL OR inv.business_id <> NEW.business_id OR inv.kind <> NEW.kind OR inv.status <> 'issued' OR inv.opening THEN
      RAISE EXCEPTION 'Nota e kreditit është për një faturë të lëshuar të të njëjtit lloj' USING ERRCODE = 'check_violation';
    END IF;
    IF inv.partner_id <> NEW.partner_id THEN
      RAISE EXCEPTION 'Nota e kreditit është me partnerin e faturës' USING ERRCODE = 'check_violation';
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
    IF NEW.kind = 'purchase' THEN
      -- Nota e furnitorit: numri i dokumentit të tij
      IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
        RAISE EXCEPTION 'Shëno numrin e notës së kreditit të furnitorit' USING ERRCODE = 'check_violation';
      END IF;
      NEW.sequence := NULL;
      RETURN NEW;
    END IF;
    -- Numri: seri e veçantë për vit, pa boshllëqe
    PERFORM pg_advisory_xact_lock(hashtext('credit_note_number:' || NEW.business_id::text));
    yr := to_char(NEW.issue_date, 'YYYY');
    SELECT COALESCE(max(sequence), 0) + 1 INTO NEW.sequence FROM credit_notes
     WHERE business_id = NEW.business_id AND kind = 'sales' AND number LIKE 'NK-' || yr || '-%';
    NEW.number := 'NK-' || yr || '-' || lpad(NEW.sequence::text, 4, '0');
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Nota e anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.reversal_entry_id IS NULL
     OR ROW(NEW.business_id, NEW.kind, NEW.number, NEW.sequence, NEW.invoice_id, NEW.partner_id, NEW.issue_date, NEW.reason, NEW.return_goods,
            NEW.warehouse_id, NEW.subtotal, NEW.vat_total, NEW.total, NEW.applied, NEW.refund, NEW.journal_entry_id, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.kind, OLD.number, OLD.sequence, OLD.invoice_id, OLD.partner_id, OLD.issue_date, OLD.reason, OLD.return_goods,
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
  -- Shitje: Kr 1200 sa kompensimi, Kr 2120 sa kthimi. Blerje: Dt 2100 sa kompensimi, Dt 1210 sa kthimi.
  SELECT COALESCE(sum(CASE WHEN NEW.kind = 'sales' THEN l.credit - l.debit ELSE l.debit - l.credit END)
                    FILTER (WHERE a.code = CASE WHEN NEW.kind = 'sales' THEN '1200' ELSE '2100' END), 0),
         COALESCE(sum(CASE WHEN NEW.kind = 'sales' THEN l.credit - l.debit ELSE l.debit - l.credit END)
                    FILTER (WHERE a.code = CASE WHEN NEW.kind = 'sales' THEN '2120' ELSE '1210' END), 0)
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
    RAISE EXCEPTION 'Malli i kthyer duhet të ketë dokument magazine' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM stock_documents d WHERE d.credit_note_id = NEW.id AND d.status = 'posted') THEN
    RAISE EXCEPTION 'Nota e anuluar ka ende dokument magazine të postuar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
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
       OR (NEW.kind IN ('sale_return', 'purchase_return')) <> (NEW.credit_note_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Shitja dhe blerja vijnë nga fatura, arka fiskale nga kuponi, kthimi nga nota e kreditit' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id AND i.status = 'issued'
        AND i.issue_date = NEW.date AND i.kind = CASE WHEN NEW.kind = 'sale' THEN 'sales'::invoice_kind ELSE 'purchase'::invoice_kind END) THEN
      RAISE EXCEPTION 'Dokumenti i referohet një fature të lëshuar në të njëjtën datë' USING ERRCODE = 'check_violation';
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
