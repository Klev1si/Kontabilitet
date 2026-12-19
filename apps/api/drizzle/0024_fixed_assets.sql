CREATE TYPE "public"."asset_status" AS ENUM('active', 'disposed');--> statement-breakpoint
CREATE TABLE "depreciation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"run_id" uuid,
	"disposal_entry_id" uuid,
	"from_month" date NOT NULL,
	"to_month" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "depreciation_lines_source_ck" CHECK (("depreciation_lines"."run_id" is null) <> ("depreciation_lines"."disposal_entry_id" is null)),
	CONSTRAINT "depreciation_lines_months_ck" CHECK ("depreciation_lines"."from_month" <= "depreciation_lines"."to_month" and extract(day from "depreciation_lines"."from_month") = 1 and extract(day from "depreciation_lines"."to_month") = 1),
	CONSTRAINT "depreciation_lines_amount_ck" CHECK ("depreciation_lines"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "depreciation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"status" "payroll_status" DEFAULT 'posted' NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "depreciation_runs_month_ck" CHECK ("depreciation_runs"."month" between 1 and 12),
	CONSTRAINT "depreciation_runs_total_ck" CHECK ("depreciation_runs"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "fixed_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"acquisition_date" date NOT NULL,
	"cost" numeric(18, 2) NOT NULL,
	"salvage" numeric(18, 2) DEFAULT '0' NOT NULL,
	"life_months" integer NOT NULL,
	"depreciation_start" date NOT NULL,
	"opening_accumulated" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax_category" text NOT NULL,
	"tax_rate" numeric(5, 2) NOT NULL,
	"notes" text,
	"status" "asset_status" DEFAULT 'active' NOT NULL,
	"disposed_at" date,
	"disposal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_assets_amounts_ck" CHECK ("fixed_assets"."cost" > 0 and "fixed_assets"."salvage" >= 0 and "fixed_assets"."opening_accumulated" >= 0
    and "fixed_assets"."salvage" + "fixed_assets"."opening_accumulated" <= "fixed_assets"."cost"),
	CONSTRAINT "fixed_assets_life_ck" CHECK ("fixed_assets"."life_months" between 1 and 1200),
	CONSTRAINT "fixed_assets_start_ck" CHECK (extract(day from "fixed_assets"."depreciation_start") = 1),
	CONSTRAINT "fixed_assets_tax_rate_ck" CHECK ("fixed_assets"."tax_rate" between 0 and 100),
	CONSTRAINT "fixed_assets_disposal_ck" CHECK (("fixed_assets"."status" = 'active') = ("fixed_assets"."disposed_at" is null and "fixed_assets"."disposal_entry_id" is null))
);
--> statement-breakpoint
ALTER TABLE "depreciation_lines" ADD CONSTRAINT "depreciation_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_lines" ADD CONSTRAINT "depreciation_lines_asset_id_fixed_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."fixed_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_lines" ADD CONSTRAINT "depreciation_lines_run_id_depreciation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."depreciation_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_lines" ADD CONSTRAINT "depreciation_lines_disposal_entry_id_journal_entries_id_fk" FOREIGN KEY ("disposal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_disposal_entry_id_journal_entries_id_fk" FOREIGN KEY ("disposal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depreciation_lines_asset_idx" ON "depreciation_lines" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "depreciation_lines_run_uq" ON "depreciation_lines" USING btree ("run_id","asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "depreciation_runs_month_uq" ON "depreciation_runs" USING btree ("business_id","year","month") WHERE "depreciation_runs"."status" = 'posted';--> statement-breakpoint
CREATE UNIQUE INDEX "fixed_assets_number_uq" ON "fixed_assets" USING btree ("business_id","number");