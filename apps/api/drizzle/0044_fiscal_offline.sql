CREATE TABLE "fiscal_offline_sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"fiscal_coupon_id" uuid NOT NULL,
	"late" boolean DEFAULT false NOT NULL,
	"synced_by" uuid NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "fiscal_offline_sales" ADD CONSTRAINT "fiscal_offline_sales_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_offline_sales" ADD CONSTRAINT "fiscal_offline_sales_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_offline_sales" ADD CONSTRAINT "fiscal_offline_sales_fiscal_coupon_id_fiscal_coupons_id_fk" FOREIGN KEY ("fiscal_coupon_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_offline_sales" ADD CONSTRAINT "fiscal_offline_sales_synced_by_users_id_fk" FOREIGN KEY ("synced_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_offline_sales_coupon_uq" ON "fiscal_offline_sales" USING btree ("fiscal_coupon_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_client_uq" ON "fiscal_coupons" USING btree ("business_id","client_id");