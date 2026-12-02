CREATE TABLE "production_order_stage_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"production_order_id" uuid NOT NULL,
	"stage_code" varchar(24) NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"technician_name" varchar(160),
	"component_lot_trace" text,
	"checklist_notes" text,
	"rework_reason" text,
	"completed_by" uuid,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "production_orders" ADD COLUMN "serial_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "production_orders" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "app_feasibility_reviews" ADD COLUMN "market_demand" text;--> statement-breakpoint
ALTER TABLE "app_feasibility_reviews" ADD COLUMN "competitor_analysis" text;--> statement-breakpoint
ALTER TABLE "app_feasibility_reviews" ADD COLUMN "target_price_vnd" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "production_order_stage_logs" ADD CONSTRAINT "production_order_stage_logs_production_order_id_production_orders_id_fk" FOREIGN KEY ("production_order_id") REFERENCES "public"."production_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_order_stage_logs" ADD CONSTRAINT "production_order_stage_logs_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prod_order_stage_log_uq" ON "production_order_stage_logs" USING btree ("production_order_id","stage_code");--> statement-breakpoint
CREATE INDEX "prod_order_stage_log_lsx_idx" ON "production_order_stage_logs" USING btree ("production_order_id");