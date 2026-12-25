CREATE TABLE dining_mobile (
 business_id uuid NOT NULL, table_no integer NOT NULL CHECK(table_no BETWEEN 1 AND 120),
 shift_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), digest text NOT NULL,
 expires timestamptz NOT NULL, lines jsonb, PRIMARY KEY(business_id,table_no),
 FOREIGN KEY(business_id,shift_id) REFERENCES dining_shifts(business_id,id)
);
--> statement-breakpoint
ALTER TABLE dining_mobile ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dining_mobile FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dining_mobile_tenant ON dining_mobile USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON dining_mobile TO kontabilist_app;
