-- Recetat dhe prodhimi: përbërësit janë artikuj me stok të të njëjtit biznes; receta (pjata) nuk ka stok të vetin,
-- nuk blihet me faturë dhe në shitje dalin përbërësit e saj.

GRANT SELECT, INSERT, UPDATE, DELETE ON item_components TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE item_components ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE item_components FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY item_components_tenant ON item_components USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

-- 1) Përbërësi: artikull me stok i të njëjtit biznes (receta brenda recetës nuk lejohet).
CREATE OR REPLACE FUNCTION item_components_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Artikulli nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.component_id AND i.business_id = NEW.business_id AND i.kind = 'stock') THEN
    RAISE EXCEPTION 'Përbërësi duhet të jetë artikull me stok i këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER item_components_guard_trg BEFORE INSERT OR UPDATE ON item_components FOR EACH ROW EXECUTE FUNCTION item_components_guard();
--> statement-breakpoint

-- 2) Lloji i artikullit: bëhet recetë vetëm pa lëvizje stoku dhe pa qenë përbërës i një tjetri.
CREATE OR REPLACE FUNCTION items_kind_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kind = 'recipe' AND OLD.kind <> 'recipe' THEN
    IF EXISTS (SELECT 1 FROM stock_movements m WHERE m.item_id = OLD.id) THEN
      RAISE EXCEPTION 'Artikulli me lëvizje stoku nuk bëhet recetë' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM item_components c WHERE c.component_id = OLD.id) THEN
      RAISE EXCEPTION 'Artikulli është përbërës i një recete: nuk bëhet vetë recetë' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER items_kind_guard_trg BEFORE INSERT OR UPDATE ON items FOR EACH ROW EXECUTE FUNCTION items_kind_guard();
--> statement-breakpoint

-- 3) Lëvizjet: vetëm artikuj me stok; "sold_item_id" vetëm një recetë e biznesit, në dokument shitjeje.
CREATE OR REPLACE FUNCTION stock_movements_kind_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.kind = 'recipe') THEN
    RAISE EXCEPTION 'Receta nuk ka stok: lëvizin përbërësit e saj' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sold_item_id IS NOT NULL AND (
       NOT EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.sold_item_id AND i.business_id = NEW.business_id AND i.kind = 'recipe')
    OR NOT EXISTS (SELECT 1 FROM stock_documents d WHERE d.id = NEW.document_id AND d.kind IN ('sale', 'pos'))) THEN
    RAISE EXCEPTION 'Përbërësit e recetës dalin vetëm me shitje' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER stock_movements_kind_guard_trg BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movements_kind_guard();
--> statement-breakpoint

-- 4) Receta nuk blihet me faturë blerjeje (blihen përbërësit).
CREATE OR REPLACE FUNCTION invoice_lines_recipe_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.item_id IS NOT NULL AND EXISTS (SELECT 1 FROM items i WHERE i.id = NEW.item_id AND i.kind = 'recipe')
     AND EXISTS (SELECT 1 FROM invoices v WHERE v.id = NEW.invoice_id AND v.kind = 'purchase') THEN
    RAISE EXCEPTION 'Receta nuk blihet: bliji përbërësit e saj' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_recipe_guard_trg BEFORE INSERT OR UPDATE ON invoice_lines FOR EACH ROW EXECUTE FUNCTION invoice_lines_recipe_guard();
--> statement-breakpoint

-- 5) Dokumenti i prodhimit: në fund të transaksionit ka saktësisht një produkt që hyn dhe të paktën një përbërës që del.
CREATE OR REPLACE FUNCTION stock_documents_production_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ins int; outs int;
BEGIN
  IF NEW.kind::text <> 'production' OR TG_OP <> 'INSERT' THEN RETURN NULL; END IF;
  SELECT count(*) FILTER (WHERE m.quantity > 0), count(*) FILTER (WHERE m.quantity < 0) INTO ins, outs
    FROM stock_movements m WHERE m.document_id = NEW.id AND NOT m.reversal;
  IF ins <> 1 OR outs < 1 OR NEW.invoice_id IS NOT NULL OR NEW.coupon_id IS NOT NULL OR NEW.credit_note_id IS NOT NULL THEN
    RAISE EXCEPTION 'Prodhimi: një produkt hyn, përbërësit dalin' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_documents_production_check_trg AFTER INSERT ON stock_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stock_documents_production_check();
