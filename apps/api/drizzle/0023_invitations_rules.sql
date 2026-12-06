-- Ftesat: i sheh dhe i menaxhon vetëm pronari/administratori i zyrës; tokeni gjendet dhe ftesa pranohet
-- vetëm përmes funksioneve më poshtë, që kontrollojnë afatin, statusin dhe email-in e përdoruesit.

GRANT SELECT, INSERT, UPDATE ON invitations TO kontabilist_app;
--> statement-breakpoint
REVOKE DELETE ON invitations FROM kontabilist_app;
--> statement-breakpoint
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invitations_admin ON invitations
  USING (business_id IN (SELECT b.id FROM businesses b WHERE b.firm_id IN (SELECT app_admin_firm_ids())))
  WITH CHECK (business_id IN (SELECT b.id FROM businesses b WHERE b.firm_id IN (SELECT app_admin_firm_ids())));
--> statement-breakpoint

-- Ftesa lind e hapur nga përdoruesi aktual; pastaj ndryshon vetëm tokeni/afati (ridërgim) ose anulohet.
-- Pranimi (accepted_at) bëhet vetëm nga app_accept_invitation.
CREATE OR REPLACE FUNCTION invitations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.accepted_at IS NOT NULL OR NEW.accepted_by IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Ftesa e re duhet të jetë e hapur' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.invited_by IS DISTINCT FROM app_current_user() THEN
      RAISE EXCEPTION 'Ftesën e dërgon vetëm përdoruesi aktual' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.expires_at <= now() THEN
      RAISE EXCEPTION 'Afati i ftesës duhet të jetë në të ardhmen' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ftesa është mbyllur dhe nuk ndryshon më' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.business_id <> OLD.business_id OR NEW.email <> OLD.email OR NEW.invited_by <> OLD.invited_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Ftesa nuk mund të kalojë te një biznes ose email tjetër' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.accepted_at IS NOT NULL OR NEW.accepted_by IS NOT NULL) AND current_user = 'kontabilist_app' THEN
    RAISE EXCEPTION 'Ftesa pranohet vetëm nga i ftuari' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER invitations_guard_trg BEFORE INSERT OR UPDATE ON invitations
  FOR EACH ROW EXECUTE FUNCTION invitations_guard();
--> statement-breakpoint

-- Të dhënat që sheh i ftuari para se të kyçet (pa qasje në tabelë).
CREATE OR REPLACE FUNCTION app_invitation_lookup(p_hash text)
RETURNS TABLE (id uuid, business_id uuid, business_name text, firm_name text, email text, role_key text, role_name text,
               invited_by_name text, expires_at timestamptz, status text, user_exists boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, b.id, b.name, f.name, i.email, r.key, r.name, u.full_name, i.expires_at,
         CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted'
              WHEN i.revoked_at IS NOT NULL THEN 'revoked'
              WHEN i.expires_at <= now() THEN 'expired'
              ELSE 'pending' END,
         EXISTS (SELECT 1 FROM users x WHERE lower(x.email) = lower(i.email))
    FROM invitations i
    JOIN businesses b ON b.id = i.business_id
    JOIN firms f ON f.id = b.firm_id
    JOIN roles r ON r.key = i.role_key
    JOIN users u ON u.id = i.invited_by
   WHERE i.token_hash = p_hash
$$;
--> statement-breakpoint

-- Pranimi: vetëm përdoruesi aktual (app.user_id), me email-in e ftesës, para afatit.
CREATE OR REPLACE FUNCTION app_accept_invitation(p_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  inv invitations%ROWTYPE;
  me uuid := app_current_user();
  my_email text;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Duhet të kyçeni' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO inv FROM invitations WHERE token_hash = p_hash FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ftesa nuk u gjet' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ftesa është pranuar tashmë' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ftesa është anuluar' USING ERRCODE = 'check_violation';
  END IF;
  IF inv.expires_at <= now() THEN
    RAISE EXCEPTION 'Ftesa ka skaduar; kërkoni një të re' USING ERRCODE = 'check_violation';
  END IF;
  SELECT email INTO my_email FROM users WHERE id = me;
  IF lower(my_email) <> lower(inv.email) THEN
    RAISE EXCEPTION 'Ftesa është për %, jo për llogarinë me të cilën jeni kyçur', inv.email USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO business_members (business_id, user_id, role_key)
  VALUES (inv.business_id, me, inv.role_key)
  ON CONFLICT (business_id, user_id) DO UPDATE SET role_key = EXCLUDED.role_key;
  UPDATE invitations SET accepted_at = now(), accepted_by = me WHERE id = inv.id;
  INSERT INTO audit_log (business_id, user_id, action, entity, entity_id, data)
  VALUES (inv.business_id, me, 'accept', 'invitation', inv.id, jsonb_build_object('roleKey', inv.role_key));
  RETURN inv.business_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_invitation_lookup(text), app_accept_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_invitation_lookup(text), app_accept_invitation(text) TO kontabilist_app;
