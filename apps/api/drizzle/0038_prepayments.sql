CREATE TYPE "public"."prepayment_status" AS ENUM('posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "income_tax_years" (
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"regime" text NOT NULL,
	"method" text NOT NULL,
	"prior_year_tax" numeric(18, 2),
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_tax_years_business_id_year_pk" PRIMARY KEY("business_id","year"),
	CONSTRAINT "income_tax_years_regime_ck" CHECK ("income_tax_years"."regime" in ('corporate', 'personal', 'gross_trade', 'gross_services', 'exempt')),
	CONSTRAINT "income_tax_years_method_ck" CHECK ("income_tax_years"."method" in ('prior_year', 'actual')),
	CONSTRAINT "income_tax_years_prior_ck" CHECK ("income_tax_years"."prior_year_tax" is null or "income_tax_years"."prior_year_tax" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tax_prepayments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"quarter" integer NOT NULL,
	"regime" text NOT NULL,
	"method" text,
	"base" numeric(18, 2) NOT NULL,
	"computed" numeric(18, 2) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"due" date NOT NULL,
	"note" text,
	"status" "prepayment_status" DEFAULT 'posted' NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_prepayments_quarter_ck" CHECK ("tax_prepayments"."quarter" between 1 and 4),
	CONSTRAINT "tax_prepayments_amount_ck" CHECK ("tax_prepayments"."amount" >= 0 and "tax_prepayments"."computed" >= 0),
	CONSTRAINT "tax_prepayments_entry_ck" CHECK (("tax_prepayments"."amount" = 0) = ("tax_prepayments"."journal_entry_id" is null))
);
--> statement-breakpoint
ALTER TABLE "income_tax_years" ADD CONSTRAINT "income_tax_years_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_years" ADD CONSTRAINT "income_tax_years_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_prepayments" ADD CONSTRAINT "tax_prepayments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_prepayments" ADD CONSTRAINT "tax_prepayments_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_prepayments" ADD CONSTRAINT "tax_prepayments_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_prepayments" ADD CONSTRAINT "tax_prepayments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_prepayments_quarter_uq" ON "tax_prepayments" USING btree ("business_id","year","quarter") WHERE "tax_prepayments"."status" = 'posted';