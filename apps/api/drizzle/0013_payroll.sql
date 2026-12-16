CREATE TYPE "public"."employment_type" AS ENUM('primary', 'secondary');--> statement-breakpoint
CREATE TYPE "public"."payroll_status" AS ENUM('draft', 'posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"personal_no" text NOT NULL,
	"position" text,
	"start_date" date NOT NULL,
	"end_date" date,
	"employment_type" "employment_type" DEFAULT 'primary' NOT NULL,
	"gross_salary" numeric(18, 2) NOT NULL,
	"employee_pension_rate" numeric(5, 2) DEFAULT '5' NOT NULL,
	"employer_pension_rate" numeric(5, 2) DEFAULT '5' NOT NULL,
	"iban" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_gross_ck" CHECK ("employees"."gross_salary" >= 0),
	CONSTRAINT "employees_pension_ck" CHECK ("employees"."employee_pension_rate" between 5 and 15 and "employees"."employer_pension_rate" between 5 and 15)
);
--> statement-breakpoint
CREATE TABLE "payroll_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"personal_no" text NOT NULL,
	"employment_type" "employment_type" NOT NULL,
	"gross" numeric(18, 2) NOT NULL,
	"employee_pension_rate" numeric(5, 2) NOT NULL,
	"employer_pension_rate" numeric(5, 2) NOT NULL,
	"employee_pension" numeric(18, 2) NOT NULL,
	"employer_pension" numeric(18, 2) NOT NULL,
	"taxable" numeric(18, 2) NOT NULL,
	"tax" numeric(18, 2) NOT NULL,
	"net" numeric(18, 2) NOT NULL,
	CONSTRAINT "payroll_lines_amounts_ck" CHECK ("payroll_lines"."gross" >= 0 and "payroll_lines"."taxable" = "payroll_lines"."gross" - "payroll_lines"."employee_pension" and "payroll_lines"."net" = "payroll_lines"."taxable" - "payroll_lines"."tax")
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"status" "payroll_status" DEFAULT 'draft' NOT NULL,
	"posting_date" date NOT NULL,
	"gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employee_pension" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employer_pension" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"journal_entry_id" uuid,
	"net_paid_entry_id" uuid,
	"taxes_paid_entry_id" uuid,
	"cancel_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "payroll_runs_month_ck" CHECK ("payroll_runs"."month" between 1 and 12),
	CONSTRAINT "payroll_runs_net_ck" CHECK ("payroll_runs"."net" = "payroll_runs"."gross" - "payroll_runs"."employee_pension" - "payroll_runs"."tax")
);
--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_net_paid_entry_id_journal_entries_id_fk" FOREIGN KEY ("net_paid_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_taxes_paid_entry_id_journal_entries_id_fk" FOREIGN KEY ("taxes_paid_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employees_personal_no_uq" ON "employees" USING btree ("business_id","personal_no");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_lines_employee_uq" ON "payroll_lines" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_month_uq" ON "payroll_runs" USING btree ("business_id","year","month") WHERE "payroll_runs"."status" <> 'cancelled';