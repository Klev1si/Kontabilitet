ALTER TABLE "fiscal_coupon_items" ADD COLUMN "discount_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD COLUMN "discount" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD COLUMN "total_discount" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD CONSTRAINT "fiscal_coupon_items_discount_ck" CHECK ("fiscal_coupon_items"."discount_percent" >= 0 and "fiscal_coupon_items"."discount_percent" < 100 and "fiscal_coupon_items"."discount" >= 0);--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_discount_ck" CHECK ("fiscal_coupons"."total_discount" >= 0);