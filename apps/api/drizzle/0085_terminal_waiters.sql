-- Terminal operators have an audit identity but no personal credentials.
ALTER TABLE users
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD CONSTRAINT users_credentials_ck CHECK (
    (email IS NOT NULL AND password_hash IS NOT NULL) OR
    (email IS NULL AND password_hash IS NULL AND two_factor_secret IS NULL AND two_factor_pending IS NULL)
  );
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_digest_users() RETURNS TABLE (user_id uuid, email text, full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.email, u.full_name FROM users u
   WHERE u.email IS NOT NULL AND coalesce((SELECT s.deadline_digest FROM user_settings s WHERE s.user_id = u.id), true)
     AND (EXISTS (SELECT 1 FROM business_members m WHERE m.user_id = u.id)
          OR EXISTS (SELECT 1 FROM firm_members f JOIN businesses b ON b.firm_id = f.firm_id
                      WHERE f.user_id = u.id AND f.role IN ('owner', 'admin')))
   ORDER BY u.created_at
$$;
