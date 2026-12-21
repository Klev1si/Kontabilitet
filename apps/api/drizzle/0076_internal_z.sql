CREATE TABLE fiscal_internal_z (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  register_id uuid NOT NULL REFERENCES cash_registers(id),
  environment fiscal_env NOT NULL,
  report_date date NOT NULL,
  number integer NOT NULL CONSTRAINT internal_z_positive CHECK (number > 0),
  closed_by uuid NOT NULL REFERENCES users(id),
  closed_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL,
  CONSTRAINT internal_z_day UNIQUE (business_id, register_id, environment, report_date),
  CONSTRAINT internal_z_number UNIQUE (business_id, environment, number)
);
--> statement-breakpoint
ALTER TABLE fiscal_internal_z ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fiscal_internal_z FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY internal_z_tenant ON fiscal_internal_z USING (business_id = app_current_business())
 WITH CHECK (business_id = app_current_business() AND EXISTS (
   SELECT 1 FROM cash_registers r WHERE r.id = register_id AND r.business_id = fiscal_internal_z.business_id));
--> statement-breakpoint
REVOKE ALL ON fiscal_internal_z FROM kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON fiscal_internal_z TO kontabilist_app;
--> statement-breakpoint
CREATE FUNCTION internal_z_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Raporti i mbyllur nuk ndryshohet ose fshihet' USING ERRCODE='check_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER internal_z_guard BEFORE UPDATE OR DELETE ON fiscal_internal_z
FOR EACH ROW EXECUTE FUNCTION internal_z_immutable();
