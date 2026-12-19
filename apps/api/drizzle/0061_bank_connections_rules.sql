-- Lidhjet me bankat: RLS, llogaria e të njëjtit biznes dhe lista e lidhjeve për sinkronizimin në sfond.

GRANT SELECT, INSERT, UPDATE, DELETE ON bank_connections TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE bank_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_connections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bank_connections_tenant ON bank_connections USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
--> statement-breakpoint

CREATE OR REPLACE FUNCTION bank_connections_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bank_accounts b WHERE b.id = NEW.bank_account_id AND b.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Llogaria bankare nuk i përket këtij biznesi' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.bank_account_id <> OLD.bank_account_id OR NEW.provider <> OLD.provider) THEN
    RAISE EXCEPTION 'Lidhja nuk kalon në llogari ose bankë tjetër: shkëputeni dhe lidheni përsëri' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.last_synced_to IS NOT NULL AND NEW.last_synced_to < NEW.sync_from THEN
    RAISE EXCEPTION 'Data e sinkronizimit është para datës së fillimit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_connections_guard_trg BEFORE INSERT OR UPDATE ON bank_connections
  FOR EACH ROW EXECUTE FUNCTION bank_connections_guard();
--> statement-breakpoint

-- Puna në sfond: lidhjet aktive (ose me gabim, që provohen përsëri) që s'janë sinkronizuar prej `minutes` minutash,
-- me përdoruesin në emër të të cilit bëhet importi (krijuesi i lidhjes nëse ende ka qasje, përndryshe pronari i zyrës).
CREATE OR REPLACE FUNCTION app_bank_sync_due(minutes integer) RETURNS TABLE (connection_id uuid, business_id uuid, acting_user uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.business_id,
         COALESCE(
           (SELECT fm.user_id FROM firm_members fm WHERE fm.firm_id = b.firm_id AND fm.user_id = c.created_by),
           (SELECT fm.user_id FROM firm_members fm WHERE fm.firm_id = b.firm_id AND fm.role IN ('owner', 'admin')
             ORDER BY (fm.role = 'owner') DESC, fm.created_at LIMIT 1))
    FROM bank_connections c JOIN businesses b ON b.id = c.business_id
   WHERE c.status IN ('active', 'error')
     AND (c.last_sync_at IS NULL OR c.last_sync_at < now() - make_interval(mins => minutes))
   ORDER BY c.last_sync_at NULLS FIRST
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_bank_sync_due(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_bank_sync_due(integer) TO kontabilist_app;
