CREATE TABLE supply_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 serial integer NOT NULL, UNIQUE(business_id,serial),
 requester uuid NOT NULL REFERENCES users(id), created timestamptz NOT NULL DEFAULT now(),
 lines jsonb NOT NULL, note text NOT NULL,
 decision text CHECK(decision IN ('approved','rejected','cancelled')),
 chosen uuid, decided_by uuid REFERENCES users(id), decided_at timestamptz, reason text,
 CHECK ((decision IS NOT DISTINCT FROM 'approved')=(chosen IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE supply_offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 request_id uuid NOT NULL REFERENCES supply_requests(id) ON DELETE CASCADE,
 supplier uuid NOT NULL REFERENCES partners(id), supplier_name text NOT NULL,
 prices jsonb NOT NULL, total numeric(18,2) NOT NULL, note text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(request_id,id)
);
--> statement-breakpoint
ALTER TABLE supply_requests ADD FOREIGN KEY(id,chosen) REFERENCES supply_offers(request_id,id);
--> statement-breakpoint
CREATE TABLE supply_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 request_id uuid NOT NULL REFERENCES supply_requests(id) ON DELETE CASCADE,
 received_by uuid NOT NULL REFERENCES users(id), created timestamptz NOT NULL DEFAULT now(),
 warehouse uuid NOT NULL REFERENCES warehouses(id), reference text NOT NULL, received_on date NOT NULL,
 quantities jsonb NOT NULL, invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
 voided boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE UNIQUE INDEX supply_receipt_ref ON supply_receipts(request_id,lower(reference)) WHERE NOT voided;
--> statement-breakpoint
CREATE INDEX supply_receipt_invoice ON supply_receipts(invoice_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['supply_requests','supply_offers','supply_receipts'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY supply_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
