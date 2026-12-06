ALTER TYPE "public"."stock_doc_kind" ADD VALUE 'purchase_return';--> statement-breakpoint
DROP INDEX "credit_notes_number_uq";--> statement-breakpoint
ALTER TABLE "credit_notes" ALTER COLUMN "sequence" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "kind" "invoice_kind" DEFAULT 'sales' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_purchase_number_uq" ON "credit_notes" USING btree ("business_id","partner_id","number") WHERE "credit_notes"."kind" = 'purchase' and "credit_notes"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_number_uq" ON "credit_notes" USING btree ("business_id","number") WHERE "credit_notes"."kind" = 'sales';