-- Inventari: RLS, artikujt dhe magazinat me lëvizje nuk fshihen, dokumenti i pandryshueshëm (vetëm anulim),
-- lëvizjet vetëm bashkë me dokumentin ose anulimin e tij, stoku jo negativ në asnjë ditë,
-- vlera e lëvizjeve përputhet me regjistrimin kontabël.

GRANT SELECT, INSERT, UPDATE, DELETE ON warehouses, items, stock_documents, stock_movements TO kontabilist_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE stock_movements_seq_seq TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouses', 'items', 'stock_documents', 'stock_movements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Magazina me dokumente nuk fshihet.
CREATE OR REPLACE FUNCTION warehouses_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_documents d WHERE d.warehouse_id = OLD.id OR d.to_warehouse_id = OLD.id) THEN
    RAISE EXCEPTION 'Magazina me dokumente nuk fshihet; çaktivizoje' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER warehouses_guard_trg BEFORE DELETE ON warehouses FOR EACH ROW EXECUTE FUNCTION warehouses_guard();
--> statement-breakpoint

-- 2) Artikulli: stoku në një llogari analitike 13xx, të hyrat në llogari të hyrash; me lëvizje nuk fshihet
--    dhe llogaria e stokut nuk ndryshon (vlera e tij është në atë llogari).
CREATE OR REPLACE FUNCTION items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM stock_movements m WHERE m.item_id = OLD.id)
       OR EXISTS (SELECT 1 FROM invoice_lines l WHERE l.item_id = OLD.id)
       OR EXISTS (SELECT 1 FROM fiscal_coupon_items l WHERE l.item_id = OLD.id) THEN
      RAISE EXCEPTION 'Artikulli i përdorur nuk fshihet; çaktivizoje' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.stock_account_id AND a.business_id = NEW.business_id
                 AND a.type = 'asset' AND a.code LIKE '13%' AND a.is_postable) THEN
    RAISE EXCEPTION 'Llogaria e stokut duhet të jetë llogari analitike 13xx' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.revenue_account_id AND a.business_id = NEW.business_id
                 AND a.type = 'revenue' AND a.is_postable) THEN
    RAISE EXCEPTION 'Llogaria e të hyrave duhet të jetë llogari analitike e të hyrave' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.stock_account_id <> OLD.stock_account_id
     AND EXISTS (SELECT 1 FROM stock_movements m WHERE m.item_id = OLD.id) THEN
    RAISE EXCEPTION 'Llogaria e stokut e artikullit me lëvizje nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER items_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON items FOR EACH ROW EXECUTE FUNCTION items_guard();
--> statement-breakpoint

-- 3) Rreshtat e faturave me artikull: artikulli i të njëjtit biznes; te blerja llogaria e rreshtit = llogaria e stokut.
CREATE OR REPLACE FUNCTION invoice_lines_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE it record; k invoice_kind;
BEGIN
  IF NEW.item_id IS NULL THEN RETURN NEW; END IF;
  SELECT business_id, stock_account_id INTO it FROM items WHERE id = NEW.item_id;
  IF it IS NULL OR it.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Artikulli nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  SELECT kind INTO k FROM invoices WHERE id = NEW.invoice_id;
  IF k = 'purchase' AND NEW.account_id <> it.stock_account_id THEN
    RAISE EXCEPTION 'Blerja e artikullit regjistrohet në llogarinë e tij të stokut' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_item_guard_trg BEFORE INSERT OR UPDATE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_lines_item_guard();
--> statement-breakpoint

-- 4) Dokumenti: krijohet i postuar; nuk fshihet; ndryshon vetëm me anulim (storno e regjistrimit, nëse ka).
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
      SELECT business_id, source, date, status INTO je FROM journal_entries WHERE id = NEW.journal_entry_id;
      IF je IS NULL OR je.business_id <> NEW.business_id OR je.source <> 'inventory' OR je.date <> NEW.date THEN
        RAISE EXCEPTION 'Dokumenti postohet me regjistrimin e vet në të njëjtën datë' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF (NEW.kind IN ('sale', 'purchase')) <> (NEW.invoice_id IS NOT NULL) OR (NEW.kind = 'pos') <> (NEW.coupon_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Shitja dhe blerja vijnë nga fatura, arka fiskale nga kuponi' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.business_id = NEW.business_id AND i.status = 'issued'
        AND i.issue_date = NEW.date AND i.kind = CASE WHEN NEW.kind = 'sale' THEN 'sales'::invoice_kind ELSE 'purchase'::invoice_kind END) THEN
      RAISE EXCEPTION 'Dokumenti i referohet një fature të lëshuar në të njëjtën datë' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Dokumenti i anuluar nuk ndryshon' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'cancelled' OR NEW.cancel_date IS NULL OR NEW.cancel_date < OLD.date
     OR (OLD.journal_entry_id IS NULL) <> (NEW.reversal_entry_id IS NULL)
     OR ROW(NEW.business_id, NEW.kind, NEW.number, NEW.date, NEW.warehouse_id, NEW.to_warehouse_id, NEW.description,
            NEW.counterpart_account_id, NEW.invoice_id, NEW.coupon_id, NEW.journal_entry_id, NEW.created_by)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.kind, OLD.number, OLD.date, OLD.warehouse_id, OLD.to_warehouse_id, OLD.description,
            OLD.counterpart_account_id, OLD.invoice_id, OLD.coupon_id, OLD.journal_entry_id, OLD.created_by) THEN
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
--> statement-breakpoint
CREATE TRIGGER stock_documents_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION stock_documents_guard();
--> statement-breakpoint

-- 5) Lëvizjet: vetëm bashkë me dokumentin (ose anulimin e tij), në magazinat e tij dhe në datën e tij; nuk ndryshojnë.
CREATE OR REPLACE FUNCTION stock_movements_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Lëvizjet e magazinës nuk ndryshohen' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO d FROM stock_documents WHERE id = NEW.document_id;
  IF d IS NULL OR d.business_id <> NEW.business_id
     OR NOT ((NOT NEW.reversal AND d.created_at = now() AND NEW.date = d.date)
          OR (NEW.reversal AND d.cancelled_at = now() AND NEW.date = d.cancel_date))
     OR NEW.warehouse_id NOT IN (d.warehouse_id, COALESCE(d.to_warehouse_id, d.warehouse_id)) THEN
    RAISE EXCEPTION 'Lëvizjet shtohen vetëm bashkë me dokumentin e tyre' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Artikulli nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER stock_movements_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movements_guard();
--> statement-breakpoint

-- 6) Në fund të transaksionit: sasia në magazinë nuk del në minus në asnjë ditë nga data e lëvizjes e tutje,
--    dhe artikulli pa sasi nuk ka vlerë.
CREATE OR REPLACE FUNCTION stock_movements_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE bad record; tot record;
BEGIN
  SELECT x.date, x.qty INTO bad FROM (
    SELECT g.date, sum(g.q) OVER (ORDER BY g.date) AS qty
      FROM (SELECT date, sum(quantity) AS q FROM stock_movements
             WHERE item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id GROUP BY date) g
  ) x WHERE x.date >= NEW.date AND x.qty < 0 ORDER BY x.date LIMIT 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Stoku i artikullit "%" në magazinën "%" del në minus më % (%)',
      (SELECT name FROM items WHERE id = NEW.item_id), (SELECT name FROM warehouses WHERE id = NEW.warehouse_id), bad.date, bad.qty
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT sum(quantity) AS q, sum(value) AS v INTO tot FROM stock_movements WHERE item_id = NEW.item_id;
  IF tot.v < 0 OR (tot.q = 0 AND tot.v <> 0) THEN
    RAISE EXCEPTION 'Vlera e stokut të artikullit "%" nuk përputhet me sasinë', (SELECT name FROM items WHERE id = NEW.item_id)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_movements_check_trg AFTER INSERT ON stock_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stock_movements_check();
--> statement-breakpoint

-- 7) Dokumenti ka lëvizje; regjistrimi i tij lëviz llogaritë e stokut sa vlera e lëvizjeve;
--    anulimi i kthen saktësisht të gjitha lëvizjet.
CREATE OR REPLACE FUNCTION stock_documents_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE diff int; st entry_status;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.document_id = NEW.id AND NOT m.reversal) THEN
    RAISE EXCEPTION 'Dokumenti i magazinës nuk ka lëvizje' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.journal_entry_id IS NOT NULL THEN
    SELECT status INTO st FROM journal_entries WHERE id = NEW.journal_entry_id;
    SELECT count(*) INTO diff FROM (
      SELECT i.stock_account_id AS account_id, sum(m.value) AS v FROM stock_movements m JOIN items i ON i.id = m.item_id
       WHERE m.document_id = NEW.id AND NOT m.reversal GROUP BY i.stock_account_id
    ) mv FULL JOIN (
      SELECT l.account_id, sum(l.debit - l.credit) AS v FROM journal_lines l
       WHERE l.entry_id = NEW.journal_entry_id
         AND l.account_id IN (SELECT i.stock_account_id FROM stock_movements m JOIN items i ON i.id = m.item_id WHERE m.document_id = NEW.id)
       GROUP BY l.account_id
    ) je ON je.account_id = mv.account_id
    WHERE COALESCE(mv.v, 0) <> COALESCE(je.v, 0);
    IF st IS DISTINCT FROM 'posted' OR diff > 0 THEN
      RAISE EXCEPTION 'Regjistrimi kontabël nuk përputhet me vlerën e lëvizjeve' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'cancelled' AND EXISTS (
    SELECT 1 FROM stock_movements m WHERE m.document_id = NEW.id GROUP BY m.item_id, m.warehouse_id
    HAVING sum(m.quantity) <> 0 OR sum(m.value) <> 0) THEN
    RAISE EXCEPTION 'Anulimi duhet t’i kthejë të gjitha lëvizjet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_documents_check_trg AFTER INSERT OR UPDATE ON stock_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stock_documents_check();
--> statement-breakpoint

-- 8) Fatura e anuluar nuk lë dokument magazine të postuar.
CREATE OR REPLACE FUNCTION invoices_stock_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM stock_documents d WHERE d.invoice_id = NEW.id AND d.status = 'posted') THEN
    RAISE EXCEPTION 'Fatura e anuluar ka ende dokument magazine të postuar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER invoices_stock_check_trg AFTER UPDATE ON invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION invoices_stock_check();
