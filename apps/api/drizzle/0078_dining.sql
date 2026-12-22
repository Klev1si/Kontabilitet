CREATE TABLE dining_config (
  business_id uuid PRIMARY KEY REFERENCES businesses(id), tables integer NOT NULL CHECK (tables BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE dining_staff (
  business_id uuid NOT NULL, waiter uuid NOT NULL, pin_hash text, badge_hash text,
  failures integer NOT NULL DEFAULT 0, locked_until timestamptz,
  PRIMARY KEY (business_id,waiter),
  FOREIGN KEY (business_id,waiter) REFERENCES business_members(business_id,user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE dining_sessions (
  business_id uuid NOT NULL, terminal uuid NOT NULL, waiter uuid NOT NULL, digest text NOT NULL, expires timestamptz NOT NULL,
  PRIMARY KEY (business_id,terminal),
  FOREIGN KEY (business_id,terminal) REFERENCES business_members(business_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (business_id,waiter) REFERENCES dining_staff(business_id,waiter) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE dining_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id),
  waiter uuid NOT NULL REFERENCES users(id), environment fiscal_env NOT NULL,
  opened timestamptz NOT NULL DEFAULT now(), closed timestamptz, counted numeric(18,2) CHECK (counted>=0),
  UNIQUE (business_id,id), CHECK ((closed IS NULL) = (counted IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX dining_open_shift ON dining_shifts(business_id,waiter) WHERE closed IS NULL;
--> statement-breakpoint
CREATE TABLE dining_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id),
  shift_id uuid NOT NULL, table_no integer NOT NULL CHECK(table_no BETWEEN 1 AND 120),
  guests integer NOT NULL CHECK(guests BETWEEN 1 AND 99), note text NOT NULL, lines jsonb NOT NULL,
  total numeric(18,2) NOT NULL CHECK(total>0), revision integer NOT NULL DEFAULT 1,
  opened timestamptz NOT NULL DEFAULT now(), finished timestamptz, reason text,
  coupon_id uuid UNIQUE REFERENCES fiscal_coupons(id), payment text CHECK(payment IN ('cash','card')),
  FOREIGN KEY (business_id,shift_id) REFERENCES dining_shifts(business_id,id),
  CHECK ((coupon_id IS NULL) = (payment IS NULL)),
  CHECK (num_nonnulls(coupon_id,reason) = CASE WHEN finished IS NULL THEN 0 ELSE 1 END)
);
--> statement-breakpoint
CREATE UNIQUE INDEX dining_occupied ON dining_orders(business_id,table_no) WHERE finished IS NULL;
--> statement-breakpoint
CREATE INDEX dining_shift_orders ON dining_orders(business_id,shift_id);
--> statement-breakpoint
ALTER TABLE dining_config ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_config FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_config_tenant ON dining_config USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_config FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON dining_config TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE dining_staff ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_staff FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_staff_tenant ON dining_staff USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_staff FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON dining_staff TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE dining_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_sessions_tenant ON dining_sessions USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_sessions FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON dining_sessions TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE dining_shifts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_shifts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_shifts_tenant ON dining_shifts USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_shifts FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON dining_shifts TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE dining_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_orders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_orders_tenant ON dining_orders USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
REVOKE ALL ON dining_orders FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON dining_orders TO kontabilist_app;
