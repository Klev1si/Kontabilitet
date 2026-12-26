ALTER TABLE invoice_lines ADD COLUMN landed boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE item_tracking (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 item_id uuid PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
 parent_id uuid REFERENCES items(id), lot text, serial text, expiry date,
 size_label text, color text, model text, fifo boolean NOT NULL DEFAULT false,
 CHECK (item_id<>parent_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX item_serial_unique ON item_tracking(business_id,lower(serial)) WHERE serial IS NOT NULL;
--> statement-breakpoint
CREATE TABLE stock_units (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE, label text NOT NULL,
 factor numeric(15,3) NOT NULL CHECK(factor>0), barcode text NOT NULL,
 UNIQUE(business_id,barcode), UNIQUE(item_id,label)
);
--> statement-breakpoint
CREATE TABLE pos_warehouses (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 device_id uuid PRIMARY KEY REFERENCES fiscal_devices(id) ON DELETE CASCADE,
 warehouse_id uuid NOT NULL REFERENCES warehouses(id)
);
--> statement-breakpoint
CREATE TABLE fifo_entries (
 seq bigserial PRIMARY KEY, business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 item_id uuid NOT NULL REFERENCES items(id), layer uuid NOT NULL,
 document_id uuid REFERENCES stock_documents(id), quantity numeric(18,3) NOT NULL CHECK(quantity<>0),
 amount numeric(18,2) NOT NULL
);
--> statement-breakpoint
CREATE INDEX fifo_item ON fifo_entries(business_id,item_id,layer);
--> statement-breakpoint
CREATE TABLE stock_damage (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 document_id uuid PRIMARY KEY REFERENCES stock_documents(id), reason text NOT NULL
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['item_tracking','stock_units','pos_warehouses','fifo_entries','stock_damage'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY stock_tool_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE ON item_tracking,pos_warehouses TO kontabilist_app;
--> statement-breakpoint
GRANT DELETE ON stock_units,pos_warehouses TO kontabilist_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE fifo_entries_seq_seq TO kontabilist_app;
--> statement-breakpoint
CREATE FUNCTION stock_barcode_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('scan:'||NEW.business_id,0));
  IF TG_TABLE_NAME='items' THEN
    IF EXISTS (SELECT 1 FROM stock_units WHERE business_id=NEW.business_id AND (lower(barcode)=lower(NEW.code) OR lower(barcode)=lower(NEW.barcode))) THEN
      RAISE EXCEPTION 'Kodi përdoret nga një paketim' USING ERRCODE='check_violation';
    END IF;
    IF NEW.unit<>OLD.unit AND EXISTS(SELECT 1 FROM stock_units WHERE item_id=NEW.id) THEN
      RAISE EXCEPTION 'Hiq njësitë alternative para ndryshimit të njësisë bazë' USING ERRCODE='check_violation';
    END IF;
  ELSIF EXISTS(SELECT 1 FROM items WHERE business_id=NEW.business_id AND lower(NEW.barcode) IN (lower(code),lower(barcode))) THEN
    RAISE EXCEPTION 'Kodi përdoret nga një artikull' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER check_item_unit_code BEFORE INSERT OR UPDATE OF code,barcode,unit ON items FOR EACH ROW EXECUTE FUNCTION stock_barcode_check();
--> statement-breakpoint
CREATE TRIGGER check_stock_unit_code BEFORE INSERT ON stock_units FOR EACH ROW EXECUTE FUNCTION stock_barcode_check();
