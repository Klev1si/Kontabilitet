CREATE TABLE "auth_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"email" text NOT NULL,
	"kind" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_events_kind_ck" CHECK ("auth_events"."kind" in ('register', 'login', 'login_failed', 'logout', 'password_changed'))
);
--> statement-breakpoint
CREATE TABLE "fiscal_coupon_prints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"coupon_id" uuid NOT NULL,
	"print_no" integer NOT NULL,
	"printed_by" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_events" ADD CONSTRAINT "auth_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_prints" ADD CONSTRAINT "fiscal_coupon_prints_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_prints" ADD CONSTRAINT "fiscal_coupon_prints_coupon_id_fiscal_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."fiscal_coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_coupon_prints" ADD CONSTRAINT "fiscal_coupon_prints_printed_by_users_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_events_user_idx" ON "auth_events" USING btree ("user_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_coupon_prints_no_uq" ON "fiscal_coupon_prints" USING btree ("coupon_id","print_no");