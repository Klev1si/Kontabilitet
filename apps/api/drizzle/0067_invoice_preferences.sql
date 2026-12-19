CREATE TABLE invoice_preferences (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  logo_png text CHECK (length(logo_png) <= 400000),
  layout text NOT NULL DEFAULT 'classic' CHECK (layout IN ('classic', 'modern')),
  accent text NOT NULL DEFAULT '#0f172a' CHECK (accent IN ('#0f172a', '#1e40af', '#0f766e', '#6b21a8', '#9f1239')),
  closing text NOT NULL DEFAULT '' CHECK (length(closing) <= 160),
  bank_mode text NOT NULL DEFAULT 'all' CHECK (bank_mode IN ('all', 'none', 'selected')),
  bank_account_id uuid REFERENCES bank_accounts(id),
  CHECK ((bank_mode = 'selected') = (bank_account_id IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE invoice_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invoice_preferences_tenant ON invoice_preferences
  USING (business_id = app_current_business())
  WITH CHECK (business_id = app_current_business() AND
    (bank_account_id IS NULL OR EXISTS (
      SELECT 1 FROM bank_accounts a WHERE a.id = invoice_preferences.bank_account_id
        AND a.business_id = invoice_preferences.business_id AND a.iban IS NOT NULL
    )));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoice_preferences TO kontabilist_app;
