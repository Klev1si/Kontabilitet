CREATE TYPE "public"."fiscal_status" AS ENUM('not_required', 'pending', 'fiscalized', 'failed');--> statement-breakpoint
CREATE TYPE "public"."invoice_kind" AS ENUM('sale', 'purchase');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'issued', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."partner_kind" AS ENUM('customer', 'supplier', 'both');--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text NOT NULL,
	"unit" text DEFAULT 'copë' NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vat_rate" numeric(5, 2) NOT NULL,
	"vat_exemption_reason" text,
	"account_id" uuid NOT NULL,
	"net" numeric(18, 2) NOT NULL,
	"vat" numeric(18, 2) NOT NULL,
	"gross" numeric(18, 2) NOT NULL,
	CONSTRAINT "invoice_lines_qty_ck" CHECK ("invoice_lines"."quantity" > 0 and "invoice_lines"."unit_price" >= 0),
	CONSTRAINT "invoice_lines_discount_ck" CHECK ("invoice_lines"."discount_pct" between 0 and 100),
	CONSTRAINT "invoice_lines_rate_ck" CHECK ("invoice_lines"."vat_rate" in (0, 8, 18)),
	CONSTRAINT "invoice_lines_net_ck" CHECK ("invoice_lines"."net" = round("invoice_lines"."quantity" * "invoice_lines"."unit_price" * (100 - "invoice_lines"."discount_pct") / 100, 2)),
	CONSTRAINT "invoice_lines_vat_ck" CHECK ("invoice_lines"."vat" = round("invoice_lines"."net" * "invoice_lines"."vat_rate" / 100, 2)),
	CONSTRAINT "invoice_lines_gross_ck" CHECK ("invoice_lines"."gross" = "invoice_lines"."net" + "invoice_lines"."vat")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"kind" "invoice_kind" NOT NULL,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"number" text,
	"seq_year" integer,
	"seq" integer,
	"partner_id" uuid NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"notes" text,
	"net_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"gross_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"journal_entry_id" uuid,
	"cancel_entry_id" uuid,
	"cancel_reason" text,
	"fiscal_status" "fiscal_status" DEFAULT 'not_required' NOT NULL,
	"fiscal_provider" text,
	"fiscal_reference" text,
	"fiscal_qr_url" text,
	"fiscal_error" text,
	"fiscalized_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"issued_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_due_ck" CHECK ("invoices"."due_date" is null or "invoices"."due_date" >= "invoices"."issue_date"),
	CONSTRAINT "invoices_totals_ck" CHECK ("invoices"."gross_total" = "invoices"."net_total" + "invoices"."vat_total")
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"kind" "partner_kind" DEFAULT 'both' NOT NULL,
	"name" text NOT NULL,
	"nui" text,
	"vat_number" text,
	"address" text,
	"municipality" text,
	"email" text,
	"phone" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancel_entry_id_journal_entries_id_fk" FOREIGN KEY ("cancel_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoices_business_date_idx" ON "invoices" USING btree ("business_id","kind","issue_date");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_sale_seq_uq" ON "invoices" USING btree ("business_id","seq_year","seq") WHERE "invoices"."kind" = 'sale';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_purchase_number_uq" ON "invoices" USING btree ("business_id","partner_id","number") WHERE "invoices"."kind" = 'purchase' and "invoices"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "partners_business_idx" ON "partners" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "partners_business_nui_uq" ON "partners" USING btree ("business_id","nui") WHERE "partners"."nui" is not null;