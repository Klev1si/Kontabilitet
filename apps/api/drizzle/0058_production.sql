CREATE TYPE "public"."item_kind" AS ENUM('stock', 'recipe');--> statement-breakpoint
ALTER TYPE "public"."stock_doc_kind" ADD VALUE 'production';--> statement-breakpoint
CREATE TABLE "item_components" (
	"business_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	CONSTRAINT "item_components_item_id_component_id_pk" PRIMARY KEY("item_id","component_id"),
	CONSTRAINT "item_components_qty_ck" CHECK ("item_components"."quantity" > 0),
	CONSTRAINT "item_components_self_ck" CHECK ("item_components"."item_id" <> "item_components"."component_id")
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "kind" "item_kind" DEFAULT 'stock' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "sold_item_id" uuid;--> statement-breakpoint
ALTER TABLE "item_components" ADD CONSTRAINT "item_components_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_components" ADD CONSTRAINT "item_components_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_components" ADD CONSTRAINT "item_components_component_id_items_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_components_component_idx" ON "item_components" USING btree ("component_id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sold_item_id_items_id_fk" FOREIGN KEY ("sold_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;