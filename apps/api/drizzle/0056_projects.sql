CREATE TYPE "public"."project_status" AS ENUM('active', 'closed');--> statement-breakpoint
CREATE TABLE "project_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_positions_ck" CHECK ("project_positions"."quantity" > 0 and "project_positions"."unit_price" >= 0 and length(btrim("project_positions"."description")) between 2 and 500
    and length(btrim("project_positions"."code")) between 1 and 20 and length(btrim("project_positions"."unit")) between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE "project_situation_lines" (
	"situation_id" uuid NOT NULL,
	"business_id" uuid NOT NULL,
	"position_id" uuid NOT NULL,
	"cumulative" numeric(18, 3) NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	CONSTRAINT "project_situation_lines_situation_id_position_id_pk" PRIMARY KEY("situation_id","position_id"),
	CONSTRAINT "project_situation_lines_ck" CHECK ("project_situation_lines"."quantity" > 0 and "project_situation_lines"."cumulative" >= "project_situation_lines"."quantity")
);
--> statement-breakpoint
CREATE TABLE "project_situations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"invoice_id" uuid,
	"net" numeric(18, 2) NOT NULL,
	"retention" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_situations_ck" CHECK ("project_situations"."net" > 0 and "project_situations"."retention" >= 0 and "project_situations"."retention" <= "project_situations"."net")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"partner_id" uuid,
	"status" "project_status" DEFAULT 'active' NOT NULL,
	"start_date" date,
	"end_date" date,
	"contract_value" numeric(18, 2),
	"budget" numeric(18, 2),
	"retention_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"revenue_account_id" uuid,
	"vat_rate" numeric(5, 2) DEFAULT '18' NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_code_ck" CHECK ("projects"."code" ~ '^[A-Za-z0-9._/-]{1,20}$'),
	CONSTRAINT "projects_name_ck" CHECK (length(btrim("projects"."name")) between 2 and 200),
	CONSTRAINT "projects_dates_ck" CHECK ("projects"."end_date" is null or "projects"."start_date" is null or "projects"."end_date" >= "projects"."start_date"),
	CONSTRAINT "projects_amounts_ck" CHECK (coalesce("projects"."contract_value", 0) >= 0 and coalesce("projects"."budget", 0) >= 0),
	CONSTRAINT "projects_retention_ck" CHECK ("projects"."retention_percent" between 0 and 30),
	CONSTRAINT "projects_vat_ck" CHECK ("projects"."vat_rate" in (0, 8, 18))
);
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "project_positions" ADD CONSTRAINT "project_positions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_positions" ADD CONSTRAINT "project_positions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situation_lines" ADD CONSTRAINT "project_situation_lines_situation_id_project_situations_id_fk" FOREIGN KEY ("situation_id") REFERENCES "public"."project_situations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situation_lines" ADD CONSTRAINT "project_situation_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situation_lines" ADD CONSTRAINT "project_situation_lines_position_id_project_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."project_positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situations" ADD CONSTRAINT "project_situations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situations" ADD CONSTRAINT "project_situations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situations" ADD CONSTRAINT "project_situations_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_situations" ADD CONSTRAINT "project_situations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_revenue_account_id_accounts_id_fk" FOREIGN KEY ("revenue_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_positions_code_uq" ON "project_positions" USING btree ("project_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "project_situations_number_uq" ON "project_situations" USING btree ("project_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_code_uq" ON "projects" USING btree ("business_id","code");--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_lines_project_idx" ON "journal_lines" USING btree ("project_id") WHERE "journal_lines"."project_id" is not null;