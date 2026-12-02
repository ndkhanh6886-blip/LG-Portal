ALTER TABLE "dept_monthly_stocktakes" ADD COLUMN "submitted_by" uuid;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD COLUMN "resolution_decision" varchar(16);--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD COLUMN "resolution_note" text;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_monthly_stocktakes_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dept_stocktake_item_product_uq" ON "dept_monthly_stocktake_items" USING btree ("stocktake_id","product_id");--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktake_items" ADD CONSTRAINT "dept_stocktake_item_actual_non_neg_chk" CHECK ("dept_monthly_stocktake_items"."actual_qty" >= 0);--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktake_items" ADD CONSTRAINT "dept_stocktake_item_resolution_chk" CHECK ("dept_monthly_stocktake_items"."resolution_status" IN ('PENDING', 'MATCHED', 'VARIANCE', 'ADJUSTED'));--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_stocktake_status_chk" CHECK ("dept_monthly_stocktakes"."status" IN ('OPEN', 'DISCREPANCY', 'COMPLETED'));--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_stocktake_period_chk" CHECK ("dept_monthly_stocktakes"."period_yyyymm" ~ '^[0-9]{4}(0[1-9]|1[0-2])$');--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_stocktake_decision_chk" CHECK ("dept_monthly_stocktakes"."resolution_decision" IS NULL OR "dept_monthly_stocktakes"."resolution_decision" IN ('ADJUST', 'RECOUNT'));