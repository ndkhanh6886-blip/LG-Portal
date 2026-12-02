CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DELETE FROM "notifications" n USING "notifications" d WHERE n."alert_id" IS NOT NULL AND n."user_id" = d."user_id" AND n."alert_id" = d."alert_id" AND n."created_at" < d."created_at";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD COLUMN "canceled_by" uuid;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD COLUMN "canceled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_canceled_by_users_id_fk" FOREIGN KEY ("canceled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partners_search_trgm_idx" ON "partners" USING gin (("code" || ' ' || "name" || ' ' || "name_unaccent" || ' ' || COALESCE("tax_code", '')) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_search_trgm_idx" ON "products" USING gin (("sku" || ' ' || "name" || ' ' || "name_unaccent") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "delivery_slip_items_pg_idx" ON "delivery_slip_items" USING btree ("delivery_slip_id");--> statement-breakpoint
CREATE INDEX "delivery_slips_so_idx" ON "delivery_slips" USING btree ("sales_order_id");--> statement-breakpoint
CREATE INDEX "delivery_slips_pr_idx" ON "delivery_slips" USING btree ("purchase_request_id");--> statement-breakpoint
CREATE INDEX "dept_return_request_items_req_idx" ON "dept_return_request_items" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "goods_receipt_items_pn_idx" ON "goods_receipt_items" USING btree ("goods_receipt_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_source_idx" ON "goods_receipts" USING btree ("source_ref_type","source_ref_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_po_idx" ON "goods_receipts" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "purchase_order_items_po_idx" ON "purchase_order_items" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "purchase_order_items_pr_item_idx" ON "purchase_order_items" USING btree ("purchase_request_item_id");--> statement-breakpoint
CREATE INDEX "purchase_request_items_pr_idx" ON "purchase_request_items" USING btree ("purchase_request_id");--> statement-breakpoint
CREATE INDEX "quotation_items_qt_idx" ON "quotation_items" USING btree ("quotation_id");--> statement-breakpoint
CREATE INDEX "sales_order_items_so_idx" ON "sales_order_items" USING btree ("sales_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_active_quotation_uq" ON "sales_orders" USING btree ("quotation_id") WHERE "sales_orders"."quotation_id" IS NOT NULL AND "sales_orders"."fulfillment_status" <> 'CANCELED';--> statement-breakpoint
CREATE INDEX "qc_records_lsx_idx" ON "qc_records" USING btree ("production_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_ar_number_uq" ON "invoices" USING btree (UPPER(TRIM("invoice_number"))) WHERE "invoices"."direction" = 'AR_CUSTOMER' AND "invoices"."invoice_number" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_ap_po_number_uq" ON "invoices" USING btree ("purchase_order_id",UPPER(TRIM("invoice_number"))) WHERE "invoices"."direction" = 'AP_SUPPLIER' AND "invoices"."invoice_number" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_alert_uq" ON "notifications" USING btree ("user_id","alert_id") WHERE "notifications"."alert_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_status_chk" CHECK ("delivery_slips"."status" IN ('PREPARING', 'ISSUED', 'RECEIVED', 'DELIVERED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_status_chk" CHECK ("goods_receipts"."status" IN ('DRAFT', 'PENDING_CONFIRM', 'CONFIRMED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "po_item_recv_lte_qty_chk" CHECK ("purchase_order_items"."received_qty" <= "purchase_order_items"."quantity");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_status_chk" CHECK ("purchase_orders"."status" IN ('DRAFT', 'APPROVED', 'ORDERED', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "pr_item_issued_lte_req_chk" CHECK ("purchase_request_items"."issued_qty" <= "purchase_request_items"."requested_qty");--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_status_chk" CHECK ("purchase_requests"."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELED', 'PARTIAL_ISSUED', 'COMPLETED'));--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_status_chk" CHECK ("quotations"."status" IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD CONSTRAINT "so_item_deliv_lte_qty_chk" CHECK ("sales_order_items"."delivered_qty" <= "sales_order_items"."quantity");--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_approval_status_chk" CHECK ("sales_orders"."approval_status" IN ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'));--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_fulfillment_status_chk" CHECK ("sales_orders"."fulfillment_status" IN ('UNDELIVERED', 'PARTIAL', 'DELIVERED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "prod_order_stocked_lte_planned_chk" CHECK ("production_orders"."stocked_qty" <= "production_orders"."planned_qty");--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "prod_order_stage_status_chk" CHECK ("production_orders"."stage_status" IN ('DRAFT', 'APPROVED', 'MECHANICAL', 'ELECTRICAL', 'ASSEMBLED', 'IN_QC', 'PARTIAL_STOCKED', 'COMPLETED', 'CANCELED'));--> statement-breakpoint
ALTER TABLE "debt_ledgers" ADD CONSTRAINT "debt_paid_lte_total_chk" CHECK ("debt_ledgers"."paid_amount" <= "debt_ledgers"."total_obligation");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_status_chk" CHECK ("payments"."status" IN ('RECORDED', 'CONFIRMED', 'REJECTED'));--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_recv_lte_planned_chk" CHECK ("subcontract_orders"."received_output_qty" <= "subcontract_orders"."planned_output_qty");--> statement-breakpoint
ALTER TABLE "subcontract_orders" ADD CONSTRAINT "subcontract_status_chk" CHECK ("subcontract_orders"."status" IN ('DRAFT', 'APPROVED', 'MATERIAL_SENT', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELED'));