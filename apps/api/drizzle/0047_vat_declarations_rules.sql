-- Të dhënat e biznesit, TVSH e pazbritshme, liruar vs 0%, dhe deklaratat e dorëzuara.

-- 1) Të dhënat ekzistuese: biznesi pa TVSH nuk e ka zbritur kurrë TVSH-në e blerjeve (ajo është në kosto).
--    Rreshtat e faturave të lëshuara dhe deklaratat doganore janë të mbrojtura nga ndryshimet, kështu
--    rregullat çaktivizohen vetëm për këtë plotësim.
ALTER TABLE invoice_lines DISABLE TRIGGER invoice_lines_guard_trg;
--> statement-breakpoint
ALTER TABLE credit_note_lines DISABLE TRIGGER credit_note_lines_guard_trg;
--> statement-breakpoint
ALTER TABLE customs_declarations DISABLE TRIGGER customs_declarations_guard_trg;
--> statement-breakpoint
DO $$
DECLARE b record;
BEGIN
  FOR b IN SELECT id FROM businesses WHERE NOT vat_registered LOOP
    PERFORM set_config('app.business_id', b.id::text, true);
    UPDATE invoice_lines l SET vat_deductible = false
      FROM invoices i WHERE i.id = l.invoice_id AND i.kind = 'purchase' AND l.business_id = b.id;
    UPDATE credit_note_lines l SET vat_deductible = false
      FROM credit_notes n WHERE n.id = l.credit_note_id AND n.kind = 'purchase' AND l.business_id = b.id;
    UPDATE customs_declarations SET vat_deductible = false WHERE business_id = b.id;
  END LOOP;
  PERFORM set_config('app.business_id', '', true);
END $$;
--> statement-breakpoint
ALTER TABLE invoice_lines ENABLE TRIGGER invoice_lines_guard_trg;
--> statement-breakpoint
ALTER TABLE credit_note_lines ENABLE TRIGGER credit_note_lines_guard_trg;
--> statement-breakpoint
ALTER TABLE customs_declarations ENABLE TRIGGER customs_declarations_guard_trg;
--> statement-breakpoint

-- 2) Biznesi: data e regjistrimit në TVSH ka kuptim vetëm kur biznesi është në TVSH; zyra dhe kategoria nuk ndryshojnë.
ALTER TABLE businesses ADD CONSTRAINT businesses_vat_from_ck CHECK (vat_registered OR vat_registered_from IS NULL);
--> statement-breakpoint
ALTER TABLE businesses ADD CONSTRAINT businesses_legal_form_ck CHECK (legal_form IS NULL OR legal_form IN ('bi', 'shpk', 'sha', 'op', 'other'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION businesses_fixed_fields() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.firm_id <> OLD.firm_id OR NEW.category_key <> OLD.category_key OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Zyra dhe kategoria e biznesit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER businesses_fixed_fields_trg BEFORE UPDATE ON businesses
  FOR EACH ROW EXECUTE FUNCTION businesses_fixed_fields();
--> statement-breakpoint

-- 3) Rreshtat e notës së kreditit ndjekin rreshtin e faturës edhe për liruar/zbritshmëri.
CREATE OR REPLACE FUNCTION credit_note_lines_vat_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE il record;
BEGIN
  SELECT vat_exempt, vat_deductible INTO il FROM invoice_lines WHERE id = NEW.invoice_line_id;
  IF il IS NULL OR NEW.vat_exempt <> il.vat_exempt OR NEW.vat_deductible <> il.vat_deductible THEN
    RAISE EXCEPTION 'Rreshti i notës ndjek rreshtin e faturës (TVSH e liruar / e zbritshme)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER credit_note_lines_vat_check_trg BEFORE INSERT ON credit_note_lines
  FOR EACH ROW EXECUTE FUNCTION credit_note_lines_vat_check();
--> statement-breakpoint

-- Shitjet nuk kanë TVSH të pazbritshme; deklarata doganore e mban zbritshmërinë me të cilën u regjistrua.
CREATE OR REPLACE FUNCTION invoice_lines_vat_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.vat_deductible AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = NEW.invoice_id AND i.kind = 'sales') THEN
    RAISE EXCEPTION 'TVSH e pazbritshme vlen vetëm për blerjet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_vat_check_trg BEFORE INSERT OR UPDATE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION invoice_lines_vat_check();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION customs_vat_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.vat_deductible <> OLD.vat_deductible THEN
    RAISE EXCEPTION 'Deklarata doganore nuk ndryshohet' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER customs_vat_fixed_trg BEFORE UPDATE ON customs_declarations
  FOR EACH ROW EXECUTE FUNCTION customs_vat_fixed();
--> statement-breakpoint

-- 4) Deklaratat e dorëzuara: RLS; nuk fshihen; e vetmja ndryshim është anulimi (p.sh. u dorëzua gabim).
GRANT SELECT, INSERT, UPDATE ON tax_declarations TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE tax_declarations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tax_declarations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tax_declarations_tenant ON tax_declarations
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint
CREATE OR REPLACE FUNCTION tax_declarations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deklarata nuk fshihet; anuloje' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'filed' THEN
      RAISE EXCEPTION 'Deklarata regjistrohet si e dorëzuar' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'filed' OR NEW.status <> 'cancelled' OR NEW.cancelled_by IS NULL
     OR ROW(NEW.business_id, NEW.kind, NEW.year, NEW.month, NEW.filed_on, NEW.reference, NEW.amount, NEW.carried_out,
            NEW.refund_requested, NEW.snapshot, NEW.note, NEW.filed_by, NEW.created_at)
        IS DISTINCT FROM
        ROW(OLD.business_id, OLD.kind, OLD.year, OLD.month, OLD.filed_on, OLD.reference, OLD.amount, OLD.carried_out,
            OLD.refund_requested, OLD.snapshot, OLD.note, OLD.filed_by, OLD.created_at)
  THEN
    RAISE EXCEPTION 'Deklarata e dorëzuar nuk ndryshohet; vetëm anulohet' USING ERRCODE = 'check_violation';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER tax_declarations_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON tax_declarations
  FOR EACH ROW EXECUTE FUNCTION tax_declarations_guard();
