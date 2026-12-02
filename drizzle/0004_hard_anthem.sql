CREATE TABLE "sales_pipeline_step_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"action_date" date,
	"summary" text,
	"customer_feedback" text,
	"next_action" text,
	"step_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"completed_by" uuid,
	"completed_at" timestamp with time zone,
	CONSTRAINT "sales_pipeline_step_log_no_chk" CHECK ("sales_pipeline_step_logs"."step_no" >= 1 AND "sales_pipeline_step_logs"."step_no" <= 8)
);
--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "code" varchar(48);--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "opportunity_title" text;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "requested_qty" numeric(18, 4) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "estimated_value" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "contact_person" varchar(160);--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "contact_phone" varchar(40);--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "contact_email" varchar(160);--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "customer_requirements" text;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "expected_close_date" date;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "outcome" varchar(24) DEFAULT 'IN_PROGRESS' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_pipeline_step_logs" ADD CONSTRAINT "sales_pipeline_step_logs_pipeline_id_sales_pipeline_activities_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."sales_pipeline_activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_pipeline_step_logs" ADD CONSTRAINT "sales_pipeline_step_logs_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_pipeline_step_logs_uq" ON "sales_pipeline_step_logs" USING btree ("pipeline_id","step_no");--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD CONSTRAINT "sales_pipeline_activities_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;