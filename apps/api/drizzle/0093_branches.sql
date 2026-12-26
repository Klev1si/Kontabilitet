CREATE TABLE business_branches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 number int NOT NULL CHECK(number BETWEEN 1 AND 999999),name text NOT NULL,address text NOT NULL,
 warehouse_id uuid NOT NULL UNIQUE REFERENCES warehouses(id),
 register_id uuid NOT NULL UNIQUE REFERENCES cash_registers(id),
 UNIQUE(business_id,number), UNIQUE(business_id,id)
);
--> statement-breakpoint
CREATE TABLE branch_managers (
 business_id uuid NOT NULL, user_id uuid NOT NULL,branch uuid NOT NULL,
 PRIMARY KEY(business_id,user_id),
 FOREIGN KEY(business_id,user_id) REFERENCES business_members(business_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(business_id,branch) REFERENCES business_branches(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE branch_staff (
 business_id uuid NOT NULL, employee_id uuid PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,branch uuid NOT NULL,
 FOREIGN KEY(business_id,branch) REFERENCES business_branches(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE branch_prices (
 business_id uuid NOT NULL,branch uuid NOT NULL,item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 price numeric(18,4) NOT NULL CHECK(price>0), PRIMARY KEY(branch,item_id),
 FOREIGN KEY(business_id,branch) REFERENCES business_branches(business_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['business_branches','branch_managers','branch_staff','branch_prices'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY branches_tenant ON %I USING (business_id=app_current_business()) WITH CHECK (business_id=app_current_business())',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO kontabilist_app',t);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT DELETE ON branch_staff,branch_prices,branch_managers TO kontabilist_app;
--> statement-breakpoint
CREATE FUNCTION branch_remove_manager() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.role_key='branch_manager' AND NEW.role_key<>OLD.role_key THEN
   DELETE FROM branch_managers WHERE business_id=OLD.business_id AND user_id=OLD.user_id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER branch_role_change AFTER UPDATE OF role_key ON business_members FOR EACH ROW EXECUTE FUNCTION branch_remove_manager();
