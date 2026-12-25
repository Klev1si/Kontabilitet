CREATE TABLE dining_bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id),
 table_no integer NOT NULL CHECK(table_no BETWEEN 1 AND 120), guest text NOT NULL,
 party integer NOT NULL CHECK(party BETWEEN 1 AND 99), starts timestamp NOT NULL, ends timestamp NOT NULL,
 outcome text CHECK(outcome IN ('cancelled','seated')), CHECK(ends>starts)
);
--> statement-breakpoint
CREATE INDEX dining_bookings_active ON dining_bookings(business_id,table_no,ends) WHERE outcome IS NULL;
--> statement-breakpoint
ALTER TABLE dining_bookings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_bookings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_bookings_tenant ON dining_bookings USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON dining_bookings TO kontabilist_app;
