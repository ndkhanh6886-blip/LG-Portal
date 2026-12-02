CREATE TABLE "product_bom_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bom_id" uuid NOT NULL,
	"component_product_id" uuid NOT NULL,
	"qty_per_unit" numeric(18, 4) NOT NULL,
	"scrap_rate_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"supply_source" varchar(24) DEFAULT 'PURCHASE' NOT NULL,
	"default_subcontractor_id" uuid,
	"unit_processing_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "bom_item_qty_pos_chk" CHECK ("product_bom_items"."qty_per_unit" > 0),
	CONSTRAINT "bom_item_scrap_non_neg_chk" CHECK ("product_bom_items"."scrap_rate_pct" >= 0),
	CONSTRAINT "bom_item_fee_non_neg_chk" CHECK ("product_bom_items"."unit_processing_fee" >= 0)
);
--> statement-breakpoint
CREATE TABLE "product_boms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"bom_version" varchar(24) DEFAULT 'V1' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subcontract_order_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subcontract_order_id" uuid NOT NULL,
	"material_product_id" uuid NOT NULL,
	"planned_qty" numeric(18, 4) NOT NULL,
	"sent_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"consumed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"scrap_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	CONSTRAINT "subcontract_mat_planned_pos_chk" CHECK ("subcontract_order_materials"."planned_qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "subcontract_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"production_order_id" uuid,
	"subcontractor_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"output_product_id" uuid NOT NULL,
	"planned_output_qty" numeric(18, 4) NOT NULL,
	"received_output_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit_processing_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"due_date" date,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subcontract_planned_pos_chk" CHECK ("subcontract_orders"."planned_output_qty" > 0),
	CONSTRAINT "subcontract_recv_non_neg_chk" CHECK ("subcontract_orders"."received_output_qty" >= 0),
	CONSTRAINT "subcontract_fee_non_neg_chk" CHECK ("subcontract_orders"."unit_processing_fee" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subcontractor_stock_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subcontractor_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"qty_held" numeric(18, 4) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subcon_bal_non_neg_chk" CHECK ("subcontractor_stock_balances"."qty_held" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subcontractor_stock_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subcontractor_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"movement_type" varchar(32) NOT NULL,
	"qty_delta" numeric(18, 4) NOT NULL,
	"balance_after" numeric(18, 4) NOT NULL,
	"subcontract_order_id" uuid NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subcon_ledger_bal_non_neg_chk" CHECK ("subcontractor_stock_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
ALTER TABLE "production_orders" ADD COLUMN "sales_order_id" uuid;--> statement-breakpoint
ALTER TABLE "product_bom_items" ADD CONSTRAINT "product_bom_items_bom_id_product_boms_id_fk" FOREIGN KEY ("bom_id") REFERENCES "public"."product_boms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_bom_items" ADD CONSTRAINT "product_bom_items_component_product_id_products_id_fk" FOREIGN KEY ("component_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_bom_items" ADD CONSTRAINT "product_bom_items_default_subcontractor_id_partners_id_fk" FOREIGN KEY ("default_subcontractor_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_boms" ADD CONSTRAINT "product_boms_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_boms" ADD CONSTRAINT "product_boms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_boms" ADD CONSTRAINT "product_boms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order_materials" ADD CONSTRAINT "subcontract_order_materials_subcontract_order_id_subcontract_orders_id_fk" FOREIGN KEY ("subcontract_order_id") REFERENCES "public"."subcontract_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_order_materials" ADD CONSTRAINT "subcontract_order_materials_material_product_id_products_id_fk" FOREIGN KEY ("material_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_production_order_id_production_orders_id_fk" FOREIGN KEY ("production_order_id") REFERENCES "public"."production_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_subcontractor_id_partners_id_fk" FOREIGN KEY ("subcontractor_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_output_product_id_products_id_fk" FOREIGN KEY ("output_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_balances" ADD CONSTRAINT "subcontractor_stock_balances_subcontractor_id_partners_id_fk" FOREIGN KEY ("subcontractor_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_balances" ADD CONSTRAINT "subcontractor_stock_balances_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_ledger" ADD CONSTRAINT "subcontractor_stock_ledger_subcontractor_id_partners_id_fk" FOREIGN KEY ("subcontractor_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_ledger" ADD CONSTRAINT "subcontractor_stock_ledger_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_ledger" ADD CONSTRAINT "subcontractor_stock_ledger_subcontract_order_id_subcontract_orders_id_fk" FOREIGN KEY ("subcontract_order_id") REFERENCES "public"."subcontract_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontractor_stock_ledger" ADD CONSTRAINT "subcontractor_stock_ledger_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_bom_items_comp_uq" ON "product_bom_items" USING btree ("bom_id","component_product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_boms_active_prod_uq" ON "product_boms" USING btree ("product_id") WHERE "product_boms"."is_active" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "subcontract_orders_code_uq" ON "subcontract_orders" USING btree ("code");--> statement-breakpoint
CREATE INDEX "subcontract_orders_vendor_idx" ON "subcontract_orders" USING btree ("subcontractor_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "subcon_bal_key_uq" ON "subcontractor_stock_balances" USING btree ("subcontractor_id","product_id",UPPER(TRIM("lot_code_norm")));--> statement-breakpoint
CREATE INDEX "subcon_ledger_vendor_idx" ON "subcontractor_stock_ledger" USING btree ("subcontractor_id","product_id","created_at");--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;