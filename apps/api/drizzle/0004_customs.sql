CREATE TYPE "public"."customs_status" AS ENUM('posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "customs_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"status" "customs_status" DEFAULT 'posted' NOT NULL,
	"number" text NOT NULL,
	"date" date NOT NULL,
	"purchase_invoice_id" uuid,
	"customs_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"duty" numeric(18, 2) DEFAULT '0' NOT NULL,
	"excise" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_base_18" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_18" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_base_8" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_8" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"cost_account_id" uuid NOT NULL,
	"credit_account_id" uuid NOT NULL,
	"notes" text,
	"journal_entry_id" uuid NOT NULL,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customs_declarations_amounts_ck" CHECK ("customs_declarations"."customs_value" >= 0 and "customs_declarations"."duty" >= 0 and "customs_declarations"."excise" >= 0 and "customs_declarations"."vat_base_18" >= 0 and "customs_declarations"."vat_18" >= 0 and "customs_declarations"."vat_base_8" >= 0 and "customs_declarations"."vat_8" >= 0),
	CONSTRAINT "customs_declarations_total_ck" CHECK ("customs_declarations"."total" = "customs_declarations"."duty" + "customs_declarations"."excise" + "customs_declarations"."vat_18" + "customs_declarations"."vat_8" and "customs_declarations"."total" > 0)
);
--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_purchase_invoice_id_invoices_id_fk" FOREIGN KEY ("purchase_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_cost_account_id_accounts_id_fk" FOREIGN KEY ("cost_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_credit_account_id_accounts_id_fk" FOREIGN KEY ("credit_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD CONSTRAINT "customs_declarations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customs_declarations_date_idx" ON "customs_declarations" USING btree ("business_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "customs_declarations_number_uq" ON "customs_declarations" USING btree ("business_id","number") WHERE "customs_declarations"."status" <> 'cancelled';