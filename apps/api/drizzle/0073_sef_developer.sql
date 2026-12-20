-- Private developer workspace. No tenant, production device or journal references.
CREATE TABLE sef_developer_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  profile_enc text NOT NULL,
  revision uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE sef_developer_profiles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sef_developer_profiles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY personal_sef ON sef_developer_profiles
  USING (user_id = app_current_user()) WITH CHECK (user_id = app_current_user());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON sef_developer_profiles TO kontabilist_app;
