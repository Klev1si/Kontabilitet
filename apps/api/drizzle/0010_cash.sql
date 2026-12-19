CREATE TYPE "public"."cash_doc_kind" AS ENUM('receipt', 'payment');--> statement-breakpoint
CREATE TYPE "public"."cash_doc_status" AS ENUM('posted', 'cancelled');--> statement-breakpoint
CREATE TABLE "cash_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"cash_register_id" uuid NOT NULL,
	"kind" "cash_doc_kind" NOT NULL,
	"status" "cash_doc_status" DEFAULT 'posted' NOT NULL,
	"number" text,
	"sequence" integer,
	"date" date NOT NULL,
	"partner_id" uuid,
	"person" text,
	"description" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"reversal_entry_id" uuid,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_documents_amount_ck" CHECK ("cash_documents"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "cash_registers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"ledger_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoice_payments" ALTER COLUMN "bank_transaction_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD COLUMN "cash_document_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_cash_register_id_cash_registers_id_fk" FOREIGN KEY ("cash_register_id") REFERENCES "public"."cash_registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_documents" ADD CONSTRAINT "cash_documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_ledger_account_id_accounts_id_fk" FOREIGN KEY ("ledger_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_documents_number_uq" ON "cash_documents" USING btree ("cash_register_id","number");--> statement-breakpoint
CREATE INDEX "cash_documents_list_idx" ON "cash_documents" USING btree ("business_id","cash_register_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_registers_ledger_uq" ON "cash_registers" USING btree ("ledger_account_id");--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_cash_document_id_cash_documents_id_fk" FOREIGN KEY ("cash_document_id") REFERENCES "public"."cash_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_payments_cash_idx" ON "invoice_payments" USING btree ("cash_document_id");--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_source_ck" CHECK (num_nonnulls("invoice_payments"."bank_transaction_id", "invoice_payments"."cash_document_id") = 1);