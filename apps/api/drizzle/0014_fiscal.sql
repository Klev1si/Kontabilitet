CREATE TYPE "public"."fiscal_coupon_status" AS ENUM('pending', 'sent', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."fiscal_coupon_type" AS ENUM('sale', 'cancel');--> statement-breakpoint
CREATE TYPE "public"."fiscal_env" AS ENUM('simulation', 'test', 'production');--> statement-breakpoint
CREATE TABLE "fiscal_coupon_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"coupon_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"tax" text NOT NULL,
	CONSTRAINT "fiscal_coupon_items_tax_ck" CHECK ("fiscal_coupon_items"."tax" in ('exempt', '0', '8', '18')),
	CONSTRAINT "fiscal_coupon_items_qty_ck" CHECK ("fiscal_coupon_items"."quantity" > 0 and "fiscal_coupon_items"."unit_price" >= 0 and "fiscal_coupon_items"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "fiscal_coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"coupon_no" bigint NOT NULL,
	"type" "fiscal_coupon_type" NOT NULL,
	"reference_id" uuid,
	"environment" "fiscal_env" NOT NULL,
	"verification_no" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"date" date NOT NULL,
	"operator" text NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"total_tax" numeric(18, 2) NOT NULL,
	"total_no_tax" numeric(18, 2) NOT NULL,
	"tax_groups" jsonb NOT NULL,
	"payments" jsonb NOT NULL,
	"details_b64" text NOT NULL,
	"signature" text NOT NULL,
	"qr_code" text NOT NULL,
	"status" "fiscal_coupon_status" DEFAULT 'pending' NOT NULL,
	"transaction_no" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"journal_entry_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_coupons_ref_ck" CHECK (("fiscal_coupons"."type" = 'cancel') = ("fiscal_coupons"."reference_id" is not null)),
	CONSTRAINT "fiscal_coupons_totals_ck" CHECK ("fiscal_coupons"."total" = "fiscal_coupons"."total_tax" + "fiscal_coupons"."total_no_tax" and "fiscal_coupons"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "fiscal_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"environment" "fiscal_env" NOT NULL,
	"branch_id" integer NOT NULL,
	"pos_id" integer NOT NULL,
	"location" text NOT NULL,
	"cash_register_id" uuid NOT NULL,
	"revenue_account_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"private_key_enc" text NOT NULL,
	"public_key_pem" text NOT NULL,
	"certificate_pem" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_devices_ids_ck" CHECK ("fiscal_devices"."branch_id" > 0 and "fiscal_devices"."pos_id" > 0)
);
--> statement-breakpoint
CREATE TABLE "fiscal_settings" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"environment" "fiscal_env" DEFAULT 'simulation' NOT NULL,
	"fiscalization_no" text,
	"application_id" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD CONSTRAINT "fiscal_coupon_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_items" ADD CONSTRAINT "fiscal_coupon_items_coupon_id_fiscal_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_reference_id_fiscal_coupons_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_devices" ADD CONSTRAINT "fiscal_devices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_devices" ADD CONSTRAINT "fiscal_devices_cash_register_id_cash_registers_id_fk" FOREIGN KEY ("cash_register_id") REFERENCES "public"."cash_registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_devices" ADD CONSTRAINT "fiscal_devices_revenue_account_id_accounts_id_fk" FOREIGN KEY ("revenue_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_devices" ADD CONSTRAINT "fiscal_devices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_settings" ADD CONSTRAINT "fiscal_settings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fiscal_coupon_items_coupon_idx" ON "fiscal_coupon_items" USING btree ("coupon_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_no_uq" ON "fiscal_coupons" USING btree ("business_id","environment","coupon_no");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_cancel_uq" ON "fiscal_coupons" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "fiscal_coupons_list_idx" ON "fiscal_coupons" USING btree ("business_id","date");--> statement-breakpoint
CREATE INDEX "fiscal_coupons_pending_idx" ON "fiscal_coupons" USING btree ("business_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_devices_pos_uq" ON "fiscal_devices" USING btree ("business_id","environment","branch_id","pos_id") WHERE "fiscal_devices"."active";