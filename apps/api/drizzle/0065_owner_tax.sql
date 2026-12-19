CREATE TYPE "public"."owner_advance_method" AS ENUM('estimate', 'prior_year');--> statement-breakpoint
CREATE TYPE "public"."owner_tax_payment_kind" AS ENUM('tax', 'pension');--> statement-breakpoint
CREATE TYPE "public"."owner_tax_regime" AS ENUM('small', 'real');--> statement-breakpoint
CREATE TABLE "owner_tax_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"quarter" integer NOT NULL,
	"kind" "owner_tax_payment_kind" NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"money_account_id" uuid NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "owner_tax_payments_quarter_ck" CHECK ("owner_tax_payments"."quarter" between 0 and 4),
	CONSTRAINT "owner_tax_payments_amount_ck" CHECK ("owner_tax_payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "owner_tax_settings" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"regime" "owner_tax_regime" DEFAULT 'small' NOT NULL,
	"owner_name" text,
	"owner_personal_no" text,
	"services_account_codes" text[] DEFAULT '{4200}'::text[] NOT NULL,
	"advance_method" "owner_advance_method" DEFAULT 'estimate' NOT NULL,
	"prior_year_tax" numeric(18, 2),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "owner_tax_payments" ADD CONSTRAINT "owner_tax_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_tax_payments" ADD CONSTRAINT "owner_tax_payments_money_account_id_accounts_id_fk" FOREIGN KEY ("money_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_tax_payments" ADD CONSTRAINT "owner_tax_payments_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_tax_payments" ADD CONSTRAINT "owner_tax_payments_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_tax_payments" ADD CONSTRAINT "owner_tax_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_tax_settings" ADD CONSTRAINT "owner_tax_settings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "owner_tax_payments_year_idx" ON "owner_tax_payments" USING btree ("business_id","year");
--> statement-breakpoint
-- Detyrimet e pronarit: RLS.

GRANT SELECT, INSERT, UPDATE, DELETE ON owner_tax_settings, owner_tax_payments TO kontabilist_app;
--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['owner_tax_settings', 'owner_tax_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business())',
      t || '_tenant', t);
  END LOOP;
END $$;
