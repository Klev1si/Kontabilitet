ALTER TABLE "items" ADD COLUMN "min_quantity" numeric(18, 3);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_min_quantity_ck" CHECK ("items"."min_quantity" >= 0);