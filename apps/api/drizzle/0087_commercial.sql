CREATE TABLE sales_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 creator uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('quote','proforma','order','delivery','monthly','yearly')),
 serial integer NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 source_id uuid REFERENCES sales_documents(id),
 payload jsonb NOT NULL, customer jsonb NOT NULL, total numeric(18,2) NOT NULL,
 cancelled boolean NOT NULL DEFAULT false,
 invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
 next_date date, UNIQUE(business_id,kind,serial)
);
--> statement-breakpoint
CREATE UNIQUE INDEX sales_one_successor ON sales_documents(source_id) WHERE NOT cancelled;
--> statement-breakpoint
CREATE TABLE sales_runs (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 schedule uuid NOT NULL REFERENCES sales_documents(id) ON DELETE CASCADE,
 issued_for date NOT NULL, invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
 PRIMARY KEY(schedule,issued_for)
);
--> statement-breakpoint
CREATE TABLE sales_terms (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
 credit_limit numeric(18,2) CHECK(credit_limit>=0),
 prices jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(business_id,partner_id)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['sales_documents','sales_terms','sales_runs'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY sales_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE INDEX sales_due ON sales_documents(next_date) WHERE NOT cancelled AND next_date IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION app_sales_due() RETURNS TABLE (business_id uuid, creator uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT d.business_id,d.creator,d.id FROM public.sales_documents d
 WHERE NOT d.cancelled AND d.next_date <= (now() AT TIME ZONE 'Europe/Belgrade')::date
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_sales_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_sales_due() TO kontabilist_app;
