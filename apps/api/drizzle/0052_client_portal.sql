CREATE TYPE "public"."client_document_kind" AS ENUM('purchase_invoice', 'sales_invoice', 'bank_statement', 'payroll', 'contract', 'other');--> statement-breakpoint
CREATE TYPE "public"."client_document_status" AS ENUM('new', 'processed', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."document_request_status" AS ENUM('open', 'fulfilled', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."email_kind" ADD VALUE 'document_request';--> statement-breakpoint
CREATE TABLE "client_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"kind" "client_document_kind" NOT NULL,
	"period" date,
	"note" text,
	"request_id" uuid,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"status" "client_document_status" DEFAULT 'new' NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_by" uuid,
	"processed_at" timestamp with time zone,
	"response" text,
	"linked_entity" "attachment_entity",
	"linked_entity_id" uuid,
	"attachment_id" uuid,
	CONSTRAINT "client_documents_size_ck" CHECK ("client_documents"."size" > 0 and "client_documents"."size" <= 20971520),
	CONSTRAINT "client_documents_sha_ck" CHECK ("client_documents"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "client_documents_period_ck" CHECK ("client_documents"."period" is null or extract(day from "client_documents"."period") = 1),
	CONSTRAINT "client_documents_link_ck" CHECK (("client_documents"."linked_entity" is null) = ("client_documents"."linked_entity_id" is null))
);
--> statement-breakpoint
CREATE TABLE "document_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" "client_document_kind" NOT NULL,
	"period" date,
	"due_date" date,
	"note" text,
	"status" "document_request_status" DEFAULT 'open' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fulfilled_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "document_requests_title_ck" CHECK (length(btrim("document_requests"."title")) between 3 and 200),
	CONSTRAINT "document_requests_period_ck" CHECK ("document_requests"."period" is null or extract(day from "document_requests"."period") = 1)
);
--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_request_id_document_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."document_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_processed_by_users_id_fk" FOREIGN KEY ("processed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_attachment_id_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_documents_business_idx" ON "client_documents" USING btree ("business_id","status","created_at");--> statement-breakpoint
CREATE INDEX "client_documents_request_idx" ON "client_documents" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "client_documents_storage_idx" ON "client_documents" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "document_requests_business_idx" ON "document_requests" USING btree ("business_id","status","due_date");