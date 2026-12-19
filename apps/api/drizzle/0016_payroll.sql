CREATE TYPE "public"."payroll_status" AS ENUM('posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"personal_no" text NOT NULL,
	"position" text,
	"start_date" date NOT NULL,
	"end_date" date,
	"primary_employer" boolean DEFAULT true NOT NULL,
	"gross_salary" numeric(18, 2) NOT NULL,
	"iban" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_personal_no_ck" CHECK ("employees"."personal_no" ~ '^[0-9]{10}$'),
	CONSTRAINT "employees_gross_ck" CHECK ("employees"."gross_salary" >= 0),
	CONSTRAINT "employees_dates_ck" CHECK ("employees"."end_date" is null or "employees"."end_date" >= "employees"."start_date")
);
--> statement-breakpoint
CREATE TABLE "payroll_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"employee_name" text NOT NULL,
	"personal_no" text NOT NULL,
	"primary_employer" boolean NOT NULL,
	"gross" numeric(18, 2) NOT NULL,
	"pension_employee" numeric(18, 2) NOT NULL,
	"pension_employer" numeric(18, 2) NOT NULL,
	"taxable" numeric(18, 2) NOT NULL,
	"tax" numeric(18, 2) NOT NULL,
	"net" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_lines_math_ck" CHECK ("payroll_lines"."gross" > 0 and "payroll_lines"."pension_employee" >= 0 and "payroll_lines"."pension_employer" >= 0 and "payroll_lines"."tax" >= 0
    and "payroll_lines"."taxable" = "payroll_lines"."gross" - "payroll_lines"."pension_employee" and "payroll_lines"."net" = "payroll_lines"."taxable" - "payroll_lines"."tax" and "payroll_lines"."net" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"pay_date" date NOT NULL,
	"status" "payroll_status" DEFAULT 'posted' NOT NULL,
	"rules_from" date NOT NULL,
	"employee_count" integer NOT NULL,
	"gross" numeric(18, 2) NOT NULL,
	"pension_employee" numeric(18, 2) NOT NULL,
	"pension_employer" numeric(18, 2) NOT NULL,
	"tax" numeric(18, 2) NOT NULL,
	"net" numeric(18, 2) NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_month_ck" CHECK ("payroll_runs"."month" between 1 and 12),
	CONSTRAINT "payroll_runs_totals_ck" CHECK ("payroll_runs"."net" = "payroll_runs"."gross" - "payroll_runs"."pension_employee" - "payroll_runs"."tax" and "payroll_runs"."net" >= 0 and "payroll_runs"."pension_employer" >= 0)
);
--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employees_personal_no_uq" ON "employees" USING btree ("business_id","personal_no");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_lines_employee_uq" ON "payroll_lines" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_month_uq" ON "payroll_runs" USING btree ("business_id","year","month") WHERE "payroll_runs"."status" = 'posted';