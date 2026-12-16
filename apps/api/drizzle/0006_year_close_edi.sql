CREATE TABLE "year_closings" (
	"business_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"entry_id" uuid NOT NULL,
	"net_result" numeric(18, 2) NOT NULL,
	"closed_by" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_closings_business_id_year_pk" PRIMARY KEY("business_id","year")
);
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "edi_zero_code" text;--> statement-breakpoint
ALTER TABLE "year_closings" ADD CONSTRAINT "year_closings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "year_closings" ADD CONSTRAINT "year_closings_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "year_closings" ADD CONSTRAINT "year_closings_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_edi_zero_ck" CHECK ("invoice_lines"."edi_zero_code" is null or ("invoice_lines"."vat_rate" = 0 and "invoice_lines"."edi_zero_code" in ('9', '10a', '10b', '10c', '11')));--> statement-breakpoint
-- Mbyllja e vitit: RLS si te tabelat e tjera të biznesit.
GRANT SELECT, INSERT, UPDATE, DELETE ON year_closings TO kontabilist_app;
--> statement-breakpoint
ALTER TABLE year_closings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE year_closings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY year_closings_tenant ON year_closings
  USING (business_id = app_current_business()) WITH CHECK (business_id = app_current_business());
