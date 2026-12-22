ALTER TABLE dining_menu ADD COLUMN station text NOT NULL DEFAULT 'none' CHECK(station IN ('none','kitchen','bar'));
--> statement-breakpoint
ALTER TABLE dining_orders ADD CONSTRAINT dining_order_tenant_id UNIQUE (business_id,id);
--> statement-breakpoint
CREATE TABLE dining_prep (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL, order_id uuid NOT NULL,
  item_id uuid NOT NULL, name text NOT NULL, qty integer NOT NULL CHECK(qty>0), note text NOT NULL,
  station text NOT NULL CHECK(station IN ('kitchen','bar')),
  status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','working','ready','served','cancelled','dismissed')),
  created timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1,
  FOREIGN KEY (business_id,order_id) REFERENCES dining_orders(business_id,id)
);
--> statement-breakpoint
CREATE INDEX dining_prep_queue ON dining_prep(business_id,status,created);
--> statement-breakpoint
CREATE INDEX dining_prep_order ON dining_prep(business_id,order_id);
--> statement-breakpoint
ALTER TABLE dining_prep ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_prep FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_prep_tenant ON dining_prep USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_prep FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON dining_prep TO kontabilist_app;
