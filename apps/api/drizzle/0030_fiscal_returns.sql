ALTER TYPE "public"."fiscal_coupon_type" ADD VALUE 'return';--> statement-breakpoint
ALTER TYPE "public"."stock_doc_kind" ADD VALUE 'pos_return';--> statement-breakpoint
ALTER TABLE "fiscal_coupons" DROP CONSTRAINT "fiscal_coupons_ref_ck";--> statement-breakpoint
DROP INDEX "fiscal_coupons_cancel_uq";--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD COLUMN "source_item_id" uuid;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD CONSTRAINT "fiscal_coupon_items_source_item_id_fiscal_coupon_items_id_fk" FOREIGN KEY ("source_item_id") REFERENCES "public"."fiscal_coupon_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fiscal_coupon_items_source_idx" ON "fiscal_coupon_items" USING btree ("source_item_id");--> statement-breakpoint
CREATE INDEX "fiscal_coupons_reference_idx" ON "fiscal_coupons" USING btree ("reference_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_cancel_uq" ON "fiscal_coupons" USING btree ("reference_id") WHERE "fiscal_coupons"."type" = 'cancel';--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_ref_ck" CHECK (("fiscal_coupons"."type"::text in ('cancel', 'return')) = ("fiscal_coupons"."reference_id" is not null));