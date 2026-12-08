ALTER TYPE "public"."email_kind" ADD VALUE 'credit_note';--> statement-breakpoint
ALTER TABLE "credit_note_lines" ADD COLUMN "extra_discount_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "own_number" text;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "own_sequence" integer;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD COLUMN "credit_note_id" uuid;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_credit_note_id_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_own_number_uq" ON "credit_notes" USING btree ("business_id","own_number") WHERE "credit_notes"."own_number" is not null;--> statement-breakpoint
ALTER TABLE "credit_note_lines" ADD CONSTRAINT "credit_note_lines_extra_discount_ck" CHECK ("credit_note_lines"."extra_discount_percent" >= 0 and "credit_note_lines"."extra_discount_percent" < 100);