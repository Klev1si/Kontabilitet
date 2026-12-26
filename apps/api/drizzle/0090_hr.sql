ALTER TABLE payroll_lines ADD COLUMN hr_detail jsonb;
--> statement-breakpoint
CREATE TABLE hr_profiles (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
 user_id uuid REFERENCES users(id), UNIQUE(business_id,user_id),
 employee_extra numeric(4,2) NOT NULL DEFAULT 0 CHECK(employee_extra BETWEEN 0 AND 10),
 employer_extra numeric(4,2) NOT NULL DEFAULT 0 CHECK(employer_extra BETWEEN 0 AND 10)
);
--> statement-breakpoint
CREATE TABLE hr_allowances (
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 year int NOT NULL, days int NOT NULL CHECK(days BETWEEN 0 AND 366), PRIMARY KEY(employee_id,year)
);
--> statement-breakpoint
CREATE TABLE hr_contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id), reference text NOT NULL, kind text NOT NULL,
 starts date NOT NULL, ends date CHECK(ends>=starts), note text NOT NULL, UNIQUE(business_id,reference)
);
--> statement-breakpoint
CREATE TABLE hr_time (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id),kind text NOT NULL CHECK(kind in ('shift','work')),
 starts timestamptz NOT NULL, ends timestamptz, pause int NOT NULL DEFAULT 0 CHECK(pause>=0),
 CHECK(ends IS NULL OR ends>starts+make_interval(mins=>pause)), CHECK(kind='work' OR ends IS NOT NULL),
 source text NOT NULL, voided boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE INDEX hr_time_range ON hr_time(employee_id,starts);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_open_clock ON hr_time(employee_id) WHERE ends IS NULL AND NOT voided;
--> statement-breakpoint
CREATE TABLE hr_leave (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id),kind text NOT NULL CHECK(kind IN ('annual','medical')),
 days date[] NOT NULL CHECK(cardinality(days)>0),requested_by uuid NOT NULL REFERENCES users(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
 decided_by uuid REFERENCES users(id), created timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE hr_adjustments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id),period date NOT NULL,
 kind text NOT NULL CHECK(kind IN ('bonus','advance','deduction','overtime')),
 label text NOT NULL, amount numeric(16,2) NOT NULL CHECK(amount>0),
 hours numeric(6,2), rate numeric(12,2), voided boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX hr_month ON hr_adjustments(business_id,period);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_advance_ref ON hr_adjustments(business_id,employee_id,lower(label)) WHERE kind='advance' AND NOT voided;
--> statement-breakpoint
CREATE INDEX hr_leave_lookup ON hr_leave(employee_id,status);
--> statement-breakpoint
CREATE INDEX hr_contract_lookup ON hr_contracts(employee_id,ends);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['hr_profiles','hr_allowances','hr_contracts','hr_time','hr_leave','hr_adjustments'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY hr_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION hr_unlink() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role_key='employee' AND (TG_OP='DELETE' OR NEW.role_key IS DISTINCT FROM OLD.role_key) THEN
    UPDATE hr_profiles SET user_id=NULL WHERE user_id=OLD.user_id AND business_id=OLD.business_id;
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER hr_unlink_user AFTER DELETE OR UPDATE OF role_key ON business_members FOR EACH ROW EXECUTE FUNCTION hr_unlink();
