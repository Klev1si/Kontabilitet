CREATE TYPE "public"."backup_coupon_status" AS ENUM('registered', 'void');--> statement-breakpoint
CREATE TABLE "fiscal_backup_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"series" text NOT NULL,
	"first_no" integer NOT NULL,
	"last_no" integer NOT NULL,
	"received_on" date NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_backup_books_range_ck" CHECK ("fiscal_backup_books"."first_no" >= 1 and "fiscal_backup_books"."last_no" >= "fiscal_backup_books"."first_no" and "fiscal_backup_books"."last_no" - "fiscal_backup_books"."first_no" < 10000)
);
--> statement-breakpoint
CREATE TABLE "fiscal_backup_coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"outage_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"status" "backup_coupon_status" NOT NULL,
	"fiscal_coupon_id" uuid,
	"void_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_backup_coupons_status_ck" CHECK (("fiscal_backup_coupons"."status" = 'registered') = ("fiscal_backup_coupons"."fiscal_coupon_id" is not null)
    and ("fiscal_backup_coupons"."status" = 'void') = ("fiscal_backup_coupons"."void_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "fiscal_outages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"reason" text NOT NULL,
	"notice" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fiscal_outages_end_ck" CHECK ("fiscal_outages"."ended_at" is null or "fiscal_outages"."ended_at" > "fiscal_outages"."started_at")
);
--> statement-breakpoint
ALTER TABLE "fiscal_backup_books" ADD CONSTRAINT "fiscal_backup_books_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_books" ADD CONSTRAINT "fiscal_backup_books_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_books" ADD CONSTRAINT "fiscal_backup_books_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_coupons" ADD CONSTRAINT "fiscal_backup_coupons_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_coupons" ADD CONSTRAINT "fiscal_backup_coupons_book_id_fiscal_backup_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."fiscal_backup_books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_coupons" ADD CONSTRAINT "fiscal_backup_coupons_outage_id_fiscal_outages_id_fk" FOREIGN KEY ("outage_id") REFERENCES "public"."fiscal_outages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_coupons" ADD CONSTRAINT "fiscal_backup_coupons_fiscal_coupon_id_fiscal_coupons_id_fk" FOREIGN KEY ("fiscal_coupon_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_backup_coupons" ADD CONSTRAINT "fiscal_backup_coupons_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_outages" ADD CONSTRAINT "fiscal_outages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_outages" ADD CONSTRAINT "fiscal_outages_device_id_fiscal_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."fiscal_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_outages" ADD CONSTRAINT "fiscal_outages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fiscal_backup_books_device_idx" ON "fiscal_backup_books" USING btree ("business_id","device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_backup_coupons_no_uq" ON "fiscal_backup_coupons" USING btree ("book_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_backup_coupons_fiscal_uq" ON "fiscal_backup_coupons" USING btree ("fiscal_coupon_id");--> statement-breakpoint
CREATE INDEX "fiscal_backup_coupons_outage_idx" ON "fiscal_backup_coupons" USING btree ("outage_id");--> statement-breakpoint
CREATE INDEX "fiscal_outages_device_idx" ON "fiscal_outages" USING btree ("business_id","device_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_outages_open_uq" ON "fiscal_outages" USING btree ("device_id") WHERE "fiscal_outages"."ended_at" is null;