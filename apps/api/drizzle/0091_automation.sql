CREATE TABLE ledger_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 creator uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('template','monthly','expense','income','bank')),
 name text NOT NULL, payload jsonb NOT NULL, active boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE TABLE ledger_dues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 plan uuid NOT NULL REFERENCES ledger_plans(id), due date NOT NULL, lines jsonb NOT NULL,
 entry_id uuid REFERENCES journal_entries(id) ON DELETE SET NULL, UNIQUE(plan,due)
);
--> statement-breakpoint
CREATE INDEX ledger_pending ON ledger_dues(due) WHERE entry_id IS NULL;
--> statement-breakpoint
CREATE TABLE ledger_options (
 business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE, approval boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE ledger_reviews (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, document uuid NOT NULL, kind text NOT NULL,
 reviewer uuid NOT NULL REFERENCES users(id), version text NOT NULL, PRIMARY KEY(business_id,kind,document)
);
--> statement-breakpoint
CREATE TABLE ledger_centres (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, department text NOT NULL
);
--> statement-breakpoint
CREATE TABLE ledger_fx (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, entry_id uuid PRIMARY KEY REFERENCES journal_entries(id) ON DELETE CASCADE,
 currency text NOT NULL, amount numeric(16,2) NOT NULL, rate numeric(18,8) NOT NULL, side text NOT NULL, account_id uuid NOT NULL REFERENCES accounts(id),
 settlement uuid REFERENCES journal_entries(id) ON DELETE SET NULL, closing_rate numeric(18,8), difference numeric(18,2)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ledger_plans','ledger_dues','ledger_options','ledger_reviews','ledger_centres','ledger_fx'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY automation_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION app_ledger_due() RETURNS TABLE(business_id uuid,creator uuid,id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT d.business_id,p.creator,d.id FROM public.ledger_dues d JOIN public.ledger_plans p ON p.id=d.plan AND p.business_id=d.business_id
 WHERE p.active AND d.entry_id IS NULL AND d.due <= (now() AT TIME ZONE 'Europe/Belgrade')::date ORDER BY d.due
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_ledger_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_ledger_due() TO kontabilist_app;
