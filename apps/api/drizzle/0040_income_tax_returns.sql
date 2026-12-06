CREATE TYPE "public"."income_tax_return_status" AS ENUM('draft', 'filed', 'cancelled');--> statement-breakpoint
CREATE TABLE "income_tax_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"status" "income_tax_return_status" DEFAULT 'draft' NOT NULL,
	"adjustments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prior_losses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"regime" text,
	"revenue" numeric(18, 2),
	"expenses" numeric(18, 2),
	"profit" numeric(18, 2),
	"adjustments_total" numeric(18, 2),
	"taxable_before_losses" numeric(18, 2),
	"losses_used" numeric(18, 2),
	"taxable" numeric(18, 2),
	"tax" numeric(18, 2),
	"prepayments" numeric(18, 2),
	"payable" numeric(18, 2),
	"snapshot" jsonb,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"filed_by" uuid,
	"filed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_tax_returns_filed_ck" CHECK ("income_tax_returns"."status" = 'draft' or ("income_tax_returns"."regime" is not null and "income_tax_returns"."revenue" is not null and "income_tax_returns"."expenses" is not null
    and "income_tax_returns"."profit" is not null and "income_tax_returns"."adjustments_total" is not null and "income_tax_returns"."taxable_before_losses" is not null and "income_tax_returns"."losses_used" is not null
    and "income_tax_returns"."taxable" is not null and "income_tax_returns"."tax" is not null and "income_tax_returns"."prepayments" is not null and "income_tax_returns"."payable" is not null and "income_tax_returns"."filed_at" is not null)),
	CONSTRAINT "income_tax_returns_amounts_ck" CHECK ("income_tax_returns"."tax" is null or ("income_tax_returns"."tax" >= 0 and "income_tax_returns"."losses_used" >= 0 and "income_tax_returns"."prepayments" >= 0 and "income_tax_returns"."payable" = "income_tax_returns"."tax" - "income_tax_returns"."prepayments")),
	CONSTRAINT "income_tax_returns_entry_ck" CHECK ("income_tax_returns"."status" = 'draft' or ("income_tax_returns"."tax" = 0) = ("income_tax_returns"."journal_entry_id" is null))
);
--> statement-breakpoint
ALTER TABLE "income_tax_returns" ADD CONSTRAINT "income_tax_returns_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_returns" ADD CONSTRAINT "income_tax_returns_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_returns" ADD CONSTRAINT "income_tax_returns_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_returns" ADD CONSTRAINT "income_tax_returns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_returns" ADD CONSTRAINT "income_tax_returns_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "income_tax_returns_year_uq" ON "income_tax_returns" USING btree ("business_id","year") WHERE "income_tax_returns"."status" <> 'cancelled';