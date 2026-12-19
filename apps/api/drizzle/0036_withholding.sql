ALTER TABLE "invoice_payments" DROP CONSTRAINT "invoice_payments_source_ck";--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD COLUMN "withholding" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "wht_category" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "wht_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "wht_amount" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "personal_number" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payments_withholding_uq" ON "invoice_payments" USING btree ("invoice_id") WHERE "invoice_payments"."withholding";--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_source_ck" CHECK (num_nonnulls("invoice_payments"."bank_transaction_id", "invoice_payments"."cash_document_id", "invoice_payments"."credit_note_id") + "invoice_payments"."withholding"::int = 1);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_wht_ck" CHECK (("invoices"."wht_category" is null) = ("invoices"."wht_rate" is null)
    and ("invoices"."wht_category" is null or ("invoices"."kind" = 'purchase' and not "invoices"."opening" and "invoices"."wht_rate" > 0 and "invoices"."wht_rate" < 100))
    and "invoices"."wht_amount" = case when "invoices"."wht_category" is null then 0 else round("invoices"."subtotal" * "invoices"."wht_rate" / 100, 2) end
    and "invoices"."wht_amount" < greatest("invoices"."total", 0.01));