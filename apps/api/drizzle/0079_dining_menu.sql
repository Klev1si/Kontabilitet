CREATE TABLE dining_menu (
  business_id uuid NOT NULL REFERENCES businesses(id), item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  category text NOT NULL, color text NOT NULL, position integer NOT NULL, favorite boolean NOT NULL,
  photo text, version uuid NOT NULL DEFAULT gen_random_uuid(), PRIMARY KEY (business_id,item_id)
);
--> statement-breakpoint
CREATE INDEX dining_paid_date ON dining_orders (business_id,finished) WHERE coupon_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE dining_menu ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_menu FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_menu_tenant ON dining_menu USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_menu FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON dining_menu TO kontabilist_app;
