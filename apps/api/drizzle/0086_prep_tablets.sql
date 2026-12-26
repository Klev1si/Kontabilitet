CREATE TABLE prep_tablets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  operator uuid NOT NULL UNIQUE,
  station text NOT NULL CHECK (station IN ('kitchen','bar')),
  label text NOT NULL,
  code_hash text UNIQUE,
  session_hash text UNIQUE,
  expires timestamptz NOT NULL,
  activated timestamptz,
  revoked timestamptz,
  FOREIGN KEY (business_id,operator) REFERENCES business_members(business_id,user_id) ON DELETE CASCADE,
  CHECK (num_nonnulls(code_hash,session_hash)=CASE WHEN revoked IS NULL THEN 1 ELSE 0 END)
);
--> statement-breakpoint
ALTER TABLE prep_tablets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE prep_tablets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY prep_tablets_business ON prep_tablets USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business());
--> statement-breakpoint
-- Initial lookup can only see the matching unexpired credential. Writes require business context.
CREATE POLICY prep_tablets_lookup ON prep_tablets FOR SELECT USING (
  revoked IS NULL AND expires>now() AND
  (code_hash=current_setting('app.prep_key',true) OR session_hash=current_setting('app.prep_key',true))
);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON prep_tablets TO kontabilist_app;
