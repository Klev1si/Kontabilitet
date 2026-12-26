CREATE TABLE crm_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 partner uuid UNIQUE REFERENCES partners(id), name text NOT NULL,email text,phone text,
 stage text NOT NULL CHECK(stage IN ('new','contacted','qualified','lost','customer')),
 segment text NOT NULL DEFAULT '', card text, discount numeric(5,2) NOT NULL DEFAULT 0 CHECK(discount BETWEEN 0 AND 100),
 enrolled timestamptz, UNIQUE(business_id,id), UNIQUE(business_id,card),
 CHECK ((partner IS NOT NULL)=(stage='customer'))
);
--> statement-breakpoint
CREATE TABLE crm_activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL,profile uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('call','meeting','email','note','task')),subject text NOT NULL,
 scheduled timestamp NOT NULL,agent uuid NOT NULL REFERENCES users(id),author uuid NOT NULL REFERENCES users(id),
 finished timestamptz,result text, FOREIGN KEY(business_id,profile) REFERENCES crm_profiles(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX crm_agenda ON crm_activities(business_id,agent,scheduled);
--> statement-breakpoint
CREATE TABLE crm_contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL,profile uuid NOT NULL,
 reference text NOT NULL,title text NOT NULL,starts date NOT NULL,ends date NOT NULL CHECK(ends>=starts),
 reminder int NOT NULL CHECK(reminder BETWEEN 0 AND 365),closed boolean NOT NULL DEFAULT false,
 UNIQUE(business_id,reference), FOREIGN KEY(business_id,profile) REFERENCES crm_profiles(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE crm_quotes (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,quote uuid PRIMARY KEY REFERENCES sales_documents(id),
 stage text NOT NULL CHECK(stage IN ('sent','negotiation','accepted','rejected')), follow date
);
--> statement-breakpoint
CREATE TABLE crm_rewards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL,profile uuid NOT NULL,
 points int NOT NULL CHECK(points>0),reference text NOT NULL,created timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,reference), FOREIGN KEY(business_id,profile) REFERENCES crm_profiles(business_id,id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crm_profiles','crm_activities','crm_contracts','crm_quotes','crm_rewards'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY crm_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
