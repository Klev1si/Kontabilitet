CREATE TABLE "fiscal_coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"coupon_no" integer,
	"type" text NOT NULL,
	"reference_coupon_no" integer,
	"verification_no" text NOT NULL,
	"env" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"details" text NOT NULL,
	"signature" text NOT NULL,
	"qr_code" text NOT NULL,
	"reason" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"transaction_no" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_coupons_type_ck" CHECK ("fiscal_coupons"."type" in ('sale', 'cancel', 'return')),
	CONSTRAINT "fiscal_coupons_status_ck" CHECK ("fiscal_coupons"."status" in ('pending', 'sent', 'rejected')),
	CONSTRAINT "fiscal_coupons_ref_ck" CHECK (("fiscal_coupons"."type" = 'sale') = ("fiscal_coupons"."reference_coupon_no" is null))
);
--> statement-breakpoint
CREATE TABLE "fiscal_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"env" text DEFAULT 'test' NOT NULL,
	"fiscalization_no" text NOT NULL,
	"branch_id" text NOT NULL,
	"pos_id" text NOT NULL,
	"application_id" text NOT NULL,
	"location" text NOT NULL,
	"item_type" text DEFAULT 'TT' NOT NULL,
	"atk_business_name" text,
	"public_key_pem" text,
	"private_key_enc" text,
	"certificate_pem" text,
	"onboarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_devices_env_ck" CHECK ("fiscal_devices"."env" in ('test', 'prod')),
	CONSTRAINT "fiscal_devices_ids_ck" CHECK ("fiscal_devices"."branch_id" ~ '^[0-9]{1,18}$' and "fiscal_devices"."pos_id" ~ '^[0-9]{1,18}$' and "fiscal_devices"."application_id" ~ '^[0-9]{1,18}$')
);
--> statement-breakpoint
CREATE TABLE "fiscal_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid,
	"coupon_id" uuid,
	"kind" text NOT NULL,
	"detail" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_method" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupons" ADD CONSTRAINT "fiscal_coupons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_devices" ADD CONSTRAINT "fiscal_devices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_events" ADD CONSTRAINT "fiscal_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_events" ADD CONSTRAINT "fiscal_events_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_events" ADD CONSTRAINT "fiscal_events_coupon_id_fiscal_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_no_uq" ON "fiscal_coupons" USING btree ("business_id","coupon_no");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_verification_uq" ON "fiscal_coupons" USING btree ("verification_no");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupons_invoice_type_uq" ON "fiscal_coupons" USING btree ("invoice_id","type");--> statement-breakpoint
CREATE INDEX "fiscal_coupons_due_idx" ON "fiscal_coupons" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_devices_business_uq" ON "fiscal_devices" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "fiscal_events_business_idx" ON "fiscal_events" USING btree ("business_id","at");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_method_ck" CHECK ("invoices"."payment_method" in ('cash', 'card', 'voucher', 'cheque', 'other'));