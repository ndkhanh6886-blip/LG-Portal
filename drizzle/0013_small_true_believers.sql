CREATE TABLE "internal_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_code" varchar(48) NOT NULL,
	"name" text NOT NULL,
	"category" varchar(32) DEFAULT 'PRODUCTION_MACHINE' NOT NULL,
	"model" varchar(120),
	"serial_no" varchar(80),
	"manufacturer" varchar(160),
	"department_id" uuid,
	"custodian_id" uuid,
	"location_name" varchar(160),
	"purchase_date" date,
	"warranty_until" date,
	"maintenance_cycle_months" integer DEFAULT 6 NOT NULL,
	"last_maintenance_date" date,
	"next_maintenance_date" date,
	"status" varchar(24) DEFAULT 'ACTIVE' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "internal_assets_cycle_non_neg_chk" CHECK ("internal_assets"."maintenance_cycle_months" >= 0)
);
--> statement-breakpoint
CREATE TABLE "maintenance_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"target_scope" varchar(24) NOT NULL,
	"maintenance_type" varchar(24) DEFAULT 'PREVENTIVE_PM' NOT NULL,
	"internal_asset_id" uuid,
	"partner_id" uuid,
	"product_id" uuid,
	"device_serial_no" varchar(80),
	"title" text NOT NULL,
	"issue_description" text,
	"work_performed" text,
	"parts_replaced" text,
	"quality_impact_assessment" text,
	"cost_vnd" numeric(18, 2) DEFAULT '0' NOT NULL,
	"scheduled_date" date NOT NULL,
	"completed_date" date,
	"next_scheduled_date" date,
	"status" varchar(24) DEFAULT 'SCHEDULED' NOT NULL,
	"assigned_to_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_orders_cost_non_neg_chk" CHECK ("maintenance_orders"."cost_vnd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "internal_assets" ADD CONSTRAINT "internal_assets_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_assets" ADD CONSTRAINT "internal_assets_custodian_id_users_id_fk" FOREIGN KEY ("custodian_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_assets" ADD CONSTRAINT "internal_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_internal_asset_id_internal_assets_id_fk" FOREIGN KEY ("internal_asset_id") REFERENCES "public"."internal_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_assigned_to_id_users_id_fk" FOREIGN KEY ("assigned_to_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "internal_assets_code_uq" ON "internal_assets" USING btree (UPPER(TRIM("asset_code")));--> statement-breakpoint
CREATE INDEX "internal_assets_status_idx" ON "internal_assets" USING btree ("status");--> statement-breakpoint
CREATE INDEX "internal_assets_next_pm_idx" ON "internal_assets" USING btree ("next_maintenance_date");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_orders_code_uq" ON "maintenance_orders" USING btree ("code");--> statement-breakpoint
CREATE INDEX "maintenance_orders_scope_idx" ON "maintenance_orders" USING btree ("target_scope","status");--> statement-breakpoint
CREATE INDEX "maintenance_orders_serial_idx" ON "maintenance_orders" USING btree ("device_serial_no");--> statement-breakpoint
CREATE INDEX "maintenance_orders_asset_idx" ON "maintenance_orders" USING btree ("internal_asset_id");