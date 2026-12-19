CREATE TYPE "public"."declaration_kind" AS ENUM('vat', 'withholding', 'payroll');--> statement-breakpoint
CREATE TYPE "public"."declaration_status" AS ENUM('filed', 'cancelled');--> statement-breakpoint
CREATE TABLE "tax_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"kind" "declaration_kind" NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"status" "declaration_status" DEFAULT 'filed' NOT NULL,
	"filed_on" date NOT NULL,
	"reference" text,
	"amount" numeric(18, 2) NOT NULL,
	"carried_out" numeric(18, 2) DEFAULT '0' NOT NULL,
	"refund_requested" boolean DEFAULT false NOT NULL,
	"snapshot" jsonb NOT NULL,
	"note" text,
	"filed_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_declarations_month_ck" CHECK ("tax_declarations"."month" between 1 and 12 and "tax_declarations"."year" between 2000 and 2100),
	CONSTRAINT "tax_declarations_amounts_ck" CHECK ("tax_declarations"."amount" >= 0 and "tax_declarations"."carried_out" >= 0 and not ("tax_declarations"."refund_requested" and "tax_declarations"."carried_out" > 0)),
	CONSTRAINT "tax_declarations_cancel_ck" CHECK (("tax_declarations"."status" = 'cancelled') = ("tax_declarations"."cancelled_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "vat_registered_from" date;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "legal_form" text;--> statement-breakpoint
ALTER TABLE "credit_note_lines" ADD COLUMN "vat_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_note_lines" ADD COLUMN "vat_deductible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "customs_declarations" ADD COLUMN "vat_deductible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "vat_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "vat_deductible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_declarations_filed_uq" ON "tax_declarations" USING btree ("business_id","kind","year","month") WHERE "tax_declarations"."status" = 'filed';--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_exempt_ck" CHECK (not "invoice_lines"."vat_exempt" or "invoice_lines"."vat_rate" = 0);