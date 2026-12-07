CREATE TYPE "public"."calendar_repeat" AS ENUM('none', 'monthly', 'quarterly', 'yearly');--> statement-breakpoint
CREATE TABLE "calendar_event_done" (
	"event_id" uuid NOT NULL,
	"business_id" uuid NOT NULL,
	"occurrence" date NOT NULL,
	"done_by" uuid NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_done_event_id_occurrence_pk" PRIMARY KEY("event_id","occurrence")
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"title" text NOT NULL,
	"date" date NOT NULL,
	"repeat" "calendar_repeat" DEFAULT 'none' NOT NULL,
	"until" date,
	"note" text,
	"amount" numeric(18, 2),
	"remind_days" integer DEFAULT 3 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_events_title_ck" CHECK (length(btrim("calendar_events"."title")) between 3 and 200),
	CONSTRAINT "calendar_events_until_ck" CHECK ("calendar_events"."until" is null or ("calendar_events"."repeat" <> 'none' and "calendar_events"."until" >= "calendar_events"."date")),
	CONSTRAINT "calendar_events_remind_ck" CHECK ("calendar_events"."remind_days" between 0 and 60),
	CONSTRAINT "calendar_events_amount_ck" CHECK ("calendar_events"."amount" is null or "calendar_events"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_feeds" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "digest_days" integer[] DEFAULT '{5,2,0}'::int[] NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_event_done" ADD CONSTRAINT "calendar_event_done_event_id_calendar_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."calendar_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_done" ADD CONSTRAINT "calendar_event_done_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_done" ADD CONSTRAINT "calendar_event_done_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_events_business_idx" ON "calendar_events" USING btree ("business_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_feeds_token_uq" ON "calendar_feeds" USING btree ("token_hash");