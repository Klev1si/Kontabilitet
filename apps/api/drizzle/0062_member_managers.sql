-- Përdoruesit e biznesit i menaxhon edhe kush ka lejen members.manage në atë biznes (kontabilisti kryesor),
-- jo vetëm pronari/administratori i zyrës. Por askush nën nivelin e zyrës nuk ndryshon apo heq qasjen e vet.

CREATE OR REPLACE FUNCTION app_member_manager_business_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id FROM businesses b WHERE b.firm_id IN (SELECT app_admin_firm_ids())
  UNION
  SELECT bm.business_id FROM business_members bm JOIN roles r ON r.key = bm.role_key
   WHERE bm.user_id = app_current_user() AND 'members.manage' = ANY (r.permissions)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_member_manager_business_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_member_manager_business_ids() TO kontabilist_app;
--> statement-breakpoint

DROP POLICY business_members_write ON business_members;
--> statement-breakpoint
CREATE POLICY business_members_write ON business_members FOR ALL
  USING (business_id IN (SELECT app_member_manager_business_ids()))
  WITH CHECK (business_id IN (SELECT app_member_manager_business_ids()));
--> statement-breakpoint
DROP POLICY invitations_admin ON invitations;
--> statement-breakpoint
CREATE POLICY invitations_admin ON invitations
  USING (business_id IN (SELECT app_member_manager_business_ids()))
  WITH CHECK (business_id IN (SELECT app_member_manager_business_ids()));
--> statement-breakpoint

-- Qasja e vet: vetëm pronari/administratori i zyrës (ose pranimi i ftesës, që bëhet nga funksioni i bazës).
CREATE OR REPLACE FUNCTION business_members_self_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  biz uuid := COALESCE(NEW.business_id, OLD.business_id);
BEGIN
  IF current_user = 'kontabilist_app'
     AND app_current_user() IN (COALESCE(NEW.user_id, OLD.user_id), COALESCE(OLD.user_id, NEW.user_id))
     AND NOT EXISTS (SELECT 1 FROM businesses b WHERE b.id = biz AND b.firm_id IN (SELECT app_admin_firm_ids())) THEN
    RAISE EXCEPTION 'Nuk mund të ndryshoni ose hiqni qasjen tuaj; këtë e bën pronari ose administratori i zyrës'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER business_members_self_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON business_members
  FOR EACH ROW EXECUTE FUNCTION business_members_self_guard();
