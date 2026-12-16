-- Stoku: RLS dhe rregullat në bazë. Lëvizjet vetëm shtohen; anulimi bëhet me lëvizje të kundërta.

GRANT SELECT, INSERT, UPDATE, DELETE ON items, warehouses, stock_documents, stock_moves TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['items', 'warehouses', 'stock_documents', 'stock_moves'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 1) Artikulli: llogaritë e të njëjtit biznes dhe të llojit të duhur. Lloji nuk ndryshon pasi ka lëvizje.
CREATE OR REPLACE FUNCTION items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM stock_moves WHERE item_id = OLD.id) OR EXISTS (SELECT 1 FROM invoice_lines WHERE item_id = OLD.id) THEN
      RAISE EXCEPTION 'Artikulli është përdorur; çaktivizoje në vend që ta fshish' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.business_id <> OLD.business_id
     OR (NEW.kind, NEW.inventory_account_id) IS DISTINCT FROM (OLD.kind, OLD.inventory_account_id))
     AND EXISTS (SELECT 1 FROM stock_moves WHERE item_id = OLD.id) THEN
    RAISE EXCEPTION 'Lloji dhe llogaria e stokut nuk ndryshohen pasi artikulli ka lëvizje' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN
    SELECT x.id, x.want FROM (VALUES
      (NEW.inventory_account_id, 'asset'::account_type), (NEW.cogs_account_id, 'expense'::account_type),
      (NEW.revenue_account_id, 'revenue'::account_type), (NEW.expense_account_id, 'expense'::account_type)) AS x(id, want)
    WHERE x.id IS NOT NULL
  LOOP
    IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = r.id AND a.business_id = NEW.business_id AND a.type = r.want) THEN
      RAISE EXCEPTION 'Llogaria e artikullit nuk i përket këtij biznesi ose nuk është e llojit të duhur' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER items_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON items
  FOR EACH ROW EXECUTE FUNCTION items_guard();
--> statement-breakpoint

-- 2) Rreshti i faturës: artikulli dhe magazina e të njëjtit biznes; malli kërkon magazinë.
CREATE OR REPLACE FUNCTION invoice_lines_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
  IF NEW.item_id IS NULL THEN RETURN NEW; END IF;
  SELECT kind INTO k FROM items WHERE id = NEW.item_id AND business_id = NEW.business_id;
  IF k IS NULL THEN
    RAISE EXCEPTION 'Artikulli nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF k = 'goods' AND NEW.warehouse_id IS NULL THEN
    RAISE EXCEPTION 'Malli kërkon magazinën' USING ERRCODE = 'check_violation';
  END IF;
  IF k = 'service' AND NEW.warehouse_id IS NOT NULL THEN
    RAISE EXCEPTION 'Shërbimi nuk ka magazinë' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.warehouse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM warehouses WHERE id = NEW.warehouse_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_item_guard_trg BEFORE INSERT OR UPDATE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_lines_item_guard();
--> statement-breakpoint

-- 3) Lëvizjet: vetëm shtohen, në periudhë të hapur, për mall të të njëjtit biznes.
CREATE OR REPLACE FUNCTION stock_moves_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Lëvizjet e stokut nuk ndryshohen dhe nuk fshihen; anulo dokumentin' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND business_id = NEW.business_id AND kind = 'goods') THEN
    RAISE EXCEPTION 'Lëvizja e stokut bëhet vetëm për mall të këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM warehouses WHERE id = NEW.warehouse_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Fatura nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stock_documents WHERE id = NEW.document_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Dokumenti nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM fiscal_periods p
     WHERE p.business_id = NEW.business_id AND p.status = 'closed'
       AND p.year = extract(year FROM NEW.date) AND p.month = extract(month FROM NEW.date)
  ) THEN
    RAISE EXCEPTION 'Periudha %/% është e mbyllur', extract(month FROM NEW.date), extract(year FROM NEW.date)
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER stock_moves_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON stock_moves
  FOR EACH ROW EXECUTE FUNCTION stock_moves_guard();
--> statement-breakpoint

-- 4) Dokumentet e stokut: numri rendor nga baza; pas regjistrimit ndryshon vetëm anulimi.
CREATE OR REPLACE FUNCTION stock_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Dokumenti i stokut nuk fshihet; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM warehouses WHERE id = NEW.warehouse_id AND business_id = NEW.business_id)
     OR (NEW.to_warehouse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM warehouses WHERE id = NEW.to_warehouse_id AND business_id = NEW.business_id)) THEN
    RAISE EXCEPTION 'Magazina nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.counter_account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.counter_account_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Llogaria nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'posted' THEN
      RAISE EXCEPTION 'Dokumenti krijohet i regjistruar' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('stock_doc_number:' || NEW.business_id::text));
    NEW.seq_year := extract(year FROM NEW.date)::int;
    SELECT COALESCE(max(seq), 0) + 1 INTO NEW.seq FROM stock_documents WHERE business_id = NEW.business_id AND seq_year = NEW.seq_year;
    NEW.number := 'ST-' || NEW.seq_year::text || '-' || lpad(NEW.seq::text, 5, '0');
    RETURN NEW;
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Dokumenti i anuluar nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.business_id, NEW.kind, NEW.number, NEW.seq_year, NEW.seq, NEW.date, NEW.warehouse_id, NEW.to_warehouse_id,
      NEW.counter_account_id, NEW.notes, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.business_id, OLD.kind, OLD.number, OLD.seq_year, OLD.seq, OLD.date, OLD.warehouse_id, OLD.to_warehouse_id,
      OLD.counter_account_id, OLD.notes, OLD.created_by, OLD.created_at)
     OR (NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id AND OLD.journal_entry_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Dokumenti i stokut nuk ndryshohet; anuloje dhe bëj një të ri' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'cancelled' THEN
    IF OLD.journal_entry_id IS NOT NULL AND NEW.cancel_entry_id IS NULL THEN
      RAISE EXCEPTION 'Anulimi kërkon regjistrimin storno' USING ERRCODE = 'check_violation';
    END IF;
    NEW.cancelled_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER stock_documents_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION stock_documents_guard();
