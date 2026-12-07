-- Kalendari: afatet e veta të biznesit (RLS sipas biznesit) dhe lidhja e kalendarit për telefonin (vetëm e përdoruesit).

GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_events, calendar_event_done TO kontabilist_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_feeds TO kontabilist_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_events', 'calendar_event_done'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE calendar_feeds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE calendar_feeds FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY calendar_feeds_self ON calendar_feeds USING (user_id = app_current_user()) WITH CHECK (user_id = app_current_user());
--> statement-breakpoint

-- Afati i vet: krijuesi është përdoruesi aktual dhe nuk ndryshon; përsëritja shënohet e kryer vetëm në një datë të saj.
CREATE OR REPLACE FUNCTION calendar_events_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND current_user = 'kontabilist_app' AND NEW.created_by IS DISTINCT FROM app_current_user() THEN
    RAISE EXCEPTION 'Afatin e krijon vetëm përdoruesi aktual' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at OR NEW.business_id <> OLD.business_id) THEN
    RAISE EXCEPTION 'Krijuesi dhe biznesi i afatit nuk ndryshojnë' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER calendar_events_guard_trg BEFORE INSERT OR UPDATE ON calendar_events
  FOR EACH ROW EXECUTE FUNCTION calendar_events_guard();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION calendar_event_done_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE e calendar_events%ROWTYPE;
DECLARE n int;
BEGIN
  SELECT * INTO e FROM calendar_events WHERE id = NEW.event_id;
  IF NOT FOUND OR e.business_id <> NEW.business_id THEN
    RAISE EXCEPTION 'Afati nuk u gjet në këtë biznes' USING ERRCODE = 'check_violation';
  END IF;
  IF current_user = 'kontabilist_app' AND NEW.done_by IS DISTINCT FROM app_current_user() THEN
    RAISE EXCEPTION 'E kryer shënohet vetëm nga përdoruesi aktual' USING ERRCODE = 'check_violation';
  END IF;
  -- Data duhet të jetë një nga përsëritjet e afatit
  n := CASE e.repeat WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'yearly' THEN 12 ELSE 0 END;
  IF NEW.occurrence < e.date OR (e.until IS NOT NULL AND NEW.occurrence > e.until)
     OR (n = 0 AND NEW.occurrence <> e.date)
     OR (n > 0 AND NOT EXISTS (
       SELECT 1 FROM generate_series(0, ((extract(year FROM NEW.occurrence) - extract(year FROM e.date)) * 12
                                         + extract(month FROM NEW.occurrence) - extract(month FROM e.date))::int) k
        WHERE k % n = 0 AND (e.date + make_interval(months => k))::date = NEW.occurrence)) THEN
    RAISE EXCEPTION 'Data nuk është një nga përsëritjet e afatit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER calendar_event_done_guard_trg BEFORE INSERT OR UPDATE ON calendar_event_done
  FOR EACH ROW EXECUTE FUNCTION calendar_event_done_guard();
--> statement-breakpoint

-- Kalendari i telefonit lexohet pa kyçje, me tokenin sekret: kthen vetëm përdoruesin, pastaj gjithçka kalon me RLS-në e tij.
CREATE OR REPLACE FUNCTION app_calendar_feed_user(p_hash text) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  UPDATE calendar_feeds SET last_used_at = now() WHERE token_hash = p_hash RETURNING user_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_calendar_feed_user(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_calendar_feed_user(text) TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE user_settings ADD CONSTRAINT user_settings_digest_days_ck
  CHECK (digest_days <@ ARRAY[0,1,2,3,5,7,10,14]::int[] AND cardinality(digest_days) BETWEEN 1 AND 8);
