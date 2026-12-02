CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" varchar(64) NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" varchar(64) NOT NULL,
	"before_json" jsonb,
	"after_json" jsonb,
	"reason" text,
	"ip_address" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_sequences" (
	"prefix" varchar(16) NOT NULL,
	"period_yymm" varchar(6) NOT NULL,
	"current_seq" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_sequences_prefix_period_yymm_pk" PRIMARY KEY("prefix","period_yymm"),
	CONSTRAINT "document_sequences_non_neg_chk" CHECK ("document_sequences"."current_seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE "file_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" varchar(160) NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" varchar(128) NOT NULL,
	"size_bytes" integer NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" uuid NOT NULL,
	"access_scope" varchar(32) DEFAULT 'DEPT_ONLY' NOT NULL,
	"department_id" uuid,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "file_attachments_size_pos_chk" CHECK ("file_attachments"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"location_type" varchar(32) DEFAULT 'WAREHOUSE' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(80) NOT NULL,
	"module" varchar(32) NOT NULL,
	"description" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"permission_id" uuid NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_id_pk" PRIMARY KEY("role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" varchar(80) PRIMARY KEY NOT NULL,
	"value_json" jsonb NOT NULL,
	"description" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(128) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip_address" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" varchar(64) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" varchar(32),
	"is_active" boolean DEFAULT true NOT NULL,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dept_material_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"department_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"qty_on_hand" numeric(18, 4) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dept_mat_qty_non_neg_chk" CHECK ("dept_material_balances"."qty_on_hand" >= 0)
);
--> statement-breakpoint
CREATE TABLE "dept_material_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"department_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"movement_type" varchar(32) NOT NULL,
	"qty_delta" numeric(18, 4) NOT NULL,
	"balance_after" numeric(18, 4) NOT NULL,
	"purpose" varchar(32) NOT NULL,
	"project_ref" text,
	"ref_type" varchar(32) NOT NULL,
	"ref_id" uuid NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dept_mat_ledger_bal_non_neg_chk" CHECK ("dept_material_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "dept_monthly_stocktake_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stocktake_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"opening_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"received_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"used_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"returned_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"book_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"actual_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"variance_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"explanation" text,
	"resolution_status" varchar(24) DEFAULT 'PENDING' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dept_monthly_stocktakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_yyyymm" varchar(6) NOT NULL,
	"department_id" uuid NOT NULL,
	"status" varchar(24) DEFAULT 'OPEN' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"partner_type" varchar(16) NOT NULL,
	"name" text NOT NULL,
	"name_unaccent" text NOT NULL,
	"tax_code" varchar(32),
	"address" text,
	"contact_name" text,
	"contact_phone" varchar(32),
	"contact_email" varchar(255),
	"payment_term_days" integer DEFAULT 30 NOT NULL,
	"assigned_sales_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" varchar(64) NOT NULL,
	"name" text NOT NULL,
	"name_unaccent" text NOT NULL,
	"item_group" varchar(32) NOT NULL,
	"is_stock_tracked" boolean DEFAULT true NOT NULL,
	"requires_lot_serial" boolean DEFAULT false NOT NULL,
	"unit" varchar(32) DEFAULT 'Cái' NOT NULL,
	"min_stock_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"default_price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"specs" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_min_stock_non_neg_chk" CHECK ("products"."min_stock_qty" >= 0),
	CONSTRAINT "products_price_non_neg_chk" CHECK ("products"."default_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "warehouse_stock_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"serial_no_norm" varchar(80) DEFAULT '' NOT NULL,
	"expiry_date" date,
	"qty_on_hand" numeric(18, 4) DEFAULT '0' NOT NULL,
	"qty_reserved" numeric(18, 4) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wh_stock_qty_on_hand_non_neg_chk" CHECK ("warehouse_stock_balances"."qty_on_hand" >= 0),
	CONSTRAINT "wh_stock_qty_reserved_non_neg_chk" CHECK ("warehouse_stock_balances"."qty_reserved" >= 0),
	CONSTRAINT "wh_stock_reserved_lte_on_hand_chk" CHECK ("warehouse_stock_balances"."qty_reserved" <= "warehouse_stock_balances"."qty_on_hand")
);
--> statement-breakpoint
CREATE TABLE "warehouse_stock_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"serial_no_norm" varchar(80) DEFAULT '' NOT NULL,
	"movement_type" varchar(32) NOT NULL,
	"qty_delta" numeric(18, 4) NOT NULL,
	"balance_after" numeric(18, 4) NOT NULL,
	"ref_type" varchar(32) NOT NULL,
	"ref_id" uuid NOT NULL,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wh_ledger_balance_non_neg_chk" CHECK ("warehouse_stock_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_slip_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_slip_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"serial_no_norm" varchar(80) DEFAULT '' NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "pg_item_qty_pos_chk" CHECK ("delivery_slip_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_slips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"slip_type" varchar(24) NOT NULL,
	"location_id" uuid NOT NULL,
	"sales_order_id" uuid,
	"purchase_request_id" uuid,
	"target_department_id" uuid,
	"status" varchar(24) DEFAULT 'PREPARING' NOT NULL,
	"is_locked_for_warehouse" boolean DEFAULT false NOT NULL,
	"delivery_date" date NOT NULL,
	"issued_by" uuid,
	"issued_at" timestamp with time zone,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dept_return_request_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_request_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"notes" text,
	CONSTRAINT "dept_ret_qty_pos_chk" CHECK ("dept_return_request_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "dept_return_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"department_id" uuid NOT NULL,
	"period_yyyymm" varchar(6) NOT NULL,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"goods_receipt_id" uuid,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goods_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"goods_receipt_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"serial_no_norm" varchar(80) DEFAULT '' NOT NULL,
	"manufacture_date" date,
	"expiry_date" date,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "pn_item_qty_pos_chk" CHECK ("goods_receipt_items"."quantity" > 0),
	CONSTRAINT "pn_item_cost_non_neg_chk" CHECK ("goods_receipt_items"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"receipt_type" varchar(24) NOT NULL,
	"location_id" uuid NOT NULL,
	"purchase_order_id" uuid,
	"source_ref_type" varchar(32),
	"source_ref_id" uuid,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"handed_over_by" uuid,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"receipt_date" date NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"purchase_request_item_id" uuid,
	"product_id" uuid NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"received_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit_price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "po_item_qty_pos_chk" CHECK ("purchase_order_items"."quantity" > 0),
	CONSTRAINT "po_item_recv_non_neg_chk" CHECK ("purchase_order_items"."received_qty" >= 0),
	CONSTRAINT "po_item_price_non_neg_chk" CHECK ("purchase_order_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_purpose" varchar(24) NOT NULL,
	"expected_delivery_date" date,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_rate" numeric(5, 2) DEFAULT '10' NOT NULL,
	"vat_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payment_term_days" integer DEFAULT 30 NOT NULL,
	"duplicated_from_id" uuid,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_request_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_request_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"requested_qty" numeric(18, 4) NOT NULL,
	"issued_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"ordered_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "pr_item_req_pos_chk" CHECK ("purchase_request_items"."requested_qty" > 0),
	CONSTRAINT "pr_item_issued_non_neg_chk" CHECK ("purchase_request_items"."issued_qty" >= 0),
	CONSTRAINT "pr_item_ordered_non_neg_chk" CHECK ("purchase_request_items"."ordered_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"department_id" uuid NOT NULL,
	"purpose" varchar(24) NOT NULL,
	"project_ref" text,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"due_date" date,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotation_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"unit" varchar(32) NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "qt_item_qty_pos_chk" CHECK ("quotation_items"."quantity" > 0),
	CONSTRAINT "qt_item_price_non_neg_chk" CHECK ("quotation_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"partner_id" uuid NOT NULL,
	"sales_rep_id" uuid NOT NULL,
	"valid_until" date,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_rate" numeric(5, 2) DEFAULT '10' NOT NULL,
	"vat_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"duplicated_from_id" uuid,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"unit" varchar(32) NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"delivered_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit_price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "so_item_qty_pos_chk" CHECK ("sales_order_items"."quantity" > 0),
	CONSTRAINT "so_item_deliv_non_neg_chk" CHECK ("sales_order_items"."delivered_qty" >= 0),
	CONSTRAINT "so_item_price_non_neg_chk" CHECK ("sales_order_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"quotation_id" uuid,
	"partner_id" uuid NOT NULL,
	"sales_rep_id" uuid NOT NULL,
	"order_type" varchar(24) DEFAULT 'STANDARD' NOT NULL,
	"approval_status" varchar(24) DEFAULT 'NOT_REQUIRED' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"fulfillment_status" varchar(24) DEFAULT 'UNDELIVERED' NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_rate" numeric(5, 2) DEFAULT '10' NOT NULL,
	"vat_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payment_term_days" integer DEFAULT 30 NOT NULL,
	"duplicated_from_id" uuid,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_pipeline_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"quotation_id" uuid,
	"sales_order_id" uuid,
	"step_no" integer NOT NULL,
	"scheduled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"notes" text,
	"owner_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_pipeline_step_chk" CHECK ("sales_pipeline_activities"."step_no" >= 1 AND "sales_pipeline_activities"."step_no" <= 8)
);
--> statement-breakpoint
CREATE TABLE "production_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"order_kind" varchar(16) DEFAULT 'COMMERCIAL' NOT NULL,
	"planned_qty" numeric(18, 4) NOT NULL,
	"stocked_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"auto_lot_code" varchar(80) NOT NULL,
	"due_date" date,
	"stage_status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prod_order_planned_pos_chk" CHECK ("production_orders"."planned_qty" > 0),
	CONSTRAINT "prod_order_stocked_non_neg_chk" CHECK ("production_orders"."stocked_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "qc_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"production_order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code" varchar(80) NOT NULL,
	"serial_list" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hw_status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"sw_status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"perf_status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"inspected_qty" numeric(18, 4) NOT NULL,
	"passed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"failed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"overall_result" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"inspected_by" uuid,
	"inspected_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qc_inspected_pos_chk" CHECK ("qc_records"."inspected_qty" > 0),
	CONSTRAINT "qc_passed_non_neg_chk" CHECK ("qc_records"."passed_qty" >= 0),
	CONSTRAINT "qc_failed_non_neg_chk" CHECK ("qc_records"."failed_qty" >= 0),
	CONSTRAINT "qc_sum_lte_inspected_chk" CHECK ("qc_records"."passed_qty" + "qc_records"."failed_qty" <= "qc_records"."inspected_qty")
);
--> statement-breakpoint
CREATE TABLE "rd_project_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rd_project_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"step_name" text NOT NULL,
	"owner_role" varchar(32) NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"completed_by" uuid,
	"completed_at" timestamp with time zone,
	"summary" text
);
--> statement-breakpoint
CREATE TABLE "rd_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"title" text NOT NULL,
	"current_step" integer DEFAULT 1 NOT NULL,
	"status" varchar(24) DEFAULT 'PROPOSED' NOT NULL,
	"lead_user_id" uuid,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rd_proj_step_chk" CHECK ("rd_projects"."current_step" >= 1 AND "rd_projects"."current_step" <= 10)
);
--> statement-breakpoint
CREATE TABLE "rma_qc_inspections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"sales_order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code_norm" varchar(80) DEFAULT '' NOT NULL,
	"serial_no_norm" varchar(80) DEFAULT '' NOT NULL,
	"returned_qty" numeric(18, 4) NOT NULL,
	"passed_for_restock_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"repair_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"scrap_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"decision" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"inspected_by" uuid,
	"inspected_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rma_qc_ret_pos_chk" CHECK ("rma_qc_inspections"."returned_qty" > 0),
	CONSTRAINT "rma_qc_split_lte_ret_chk" CHECK ("rma_qc_inspections"."passed_for_restock_qty" + "rma_qc_inspections"."repair_qty" + "rma_qc_inspections"."scrap_qty" <= "rma_qc_inspections"."returned_qty")
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"alert_code" varchar(32) NOT NULL,
	"dedup_key" varchar(160) NOT NULL,
	"severity" varchar(16) DEFAULT 'WARNING' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"escalated_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_feasibility_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rd_project_id" uuid NOT NULL,
	"recommendation" varchar(24) NOT NULL,
	"technical_notes" text,
	"clinical_lab_notes" text,
	"reviewed_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"ticket_type" varchar(24) NOT NULL,
	"partner_id" uuid NOT NULL,
	"sales_order_id" uuid,
	"demo_product_id" uuid,
	"device_serial_no" varchar(80),
	"demo_return_due_date" date,
	"assigned_app_id" uuid,
	"current_step" integer DEFAULT 1 NOT NULL,
	"plan_approved_by" uuid,
	"plan_approved_at" timestamp with time zone,
	"status" varchar(24) DEFAULT 'PROPOSED' NOT NULL,
	"report_summary" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_ticket_step_chk" CHECK ("app_tickets"."current_step" >= 1 AND "app_tickets"."current_step" <= 6)
);
--> statement-breakpoint
CREATE TABLE "debt_ledgers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"debt_type" varchar(8) NOT NULL,
	"partner_id" uuid NOT NULL,
	"source_type" varchar(24) NOT NULL,
	"source_id" uuid NOT NULL,
	"total_obligation" numeric(18, 2) DEFAULT '0' NOT NULL,
	"paid_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"due_date" date,
	"payment_status" varchar(16) DEFAULT 'UNPAID' NOT NULL,
	"overdue_status" varchar(16) DEFAULT 'NOT_DUE' NOT NULL,
	"is_financially_closed" boolean DEFAULT false NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "debt_total_non_neg_chk" CHECK ("debt_ledgers"."total_obligation" >= 0),
	CONSTRAINT "debt_paid_non_neg_chk" CHECK ("debt_ledgers"."paid_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"direction" varchar(16) NOT NULL,
	"delivery_slip_id" uuid,
	"purchase_order_id" uuid,
	"invoice_number" varchar(64),
	"invoice_date" date,
	"invoice_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(24) DEFAULT 'NOT_ISSUED' NOT NULL,
	"is_amount_mismatch" boolean DEFAULT false NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legal_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"contract_type" varchar(32) NOT NULL,
	"title" text NOT NULL,
	"partner_id" uuid,
	"sales_order_id" uuid,
	"purchase_order_id" uuid,
	"effective_date" date,
	"expiry_date" date,
	"review_status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"is_confidential" boolean DEFAULT true NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legal_product_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"product_id" uuid NOT NULL,
	"reg_type" varchar(32) NOT NULL,
	"device_class" varchar(8) DEFAULT 'NA' NOT NULL,
	"license_number" varchar(120) NOT NULL,
	"issuing_authority" text,
	"issue_date" date,
	"expiry_date" date,
	"status" varchar(24) DEFAULT 'VALID' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"alert_id" uuid,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"entity_type" varchar(64) NOT NULL,
	"entity_id" uuid NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"debt_ledger_id" uuid NOT NULL,
	"payment_kind" varchar(16) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"payment_date" date NOT NULL,
	"method" varchar(24) DEFAULT 'BANK_TRANSFER' NOT NULL,
	"status" varchar(16) DEFAULT 'RECORDED' NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_amount_pos_chk" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_attachments" ADD CONSTRAINT "file_attachments_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_attachments" ADD CONSTRAINT "file_attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_material_balances" ADD CONSTRAINT "dept_material_balances_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_material_balances" ADD CONSTRAINT "dept_material_balances_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_material_ledger" ADD CONSTRAINT "dept_material_ledger_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_material_ledger" ADD CONSTRAINT "dept_material_ledger_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_material_ledger" ADD CONSTRAINT "dept_material_ledger_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktake_items" ADD CONSTRAINT "dept_monthly_stocktake_items_stocktake_id_dept_monthly_stocktakes_id_fk" FOREIGN KEY ("stocktake_id") REFERENCES "public"."dept_monthly_stocktakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktake_items" ADD CONSTRAINT "dept_monthly_stocktake_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_monthly_stocktakes_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_monthly_stocktakes_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_monthly_stocktakes" ADD CONSTRAINT "dept_monthly_stocktakes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_assigned_sales_id_users_id_fk" FOREIGN KEY ("assigned_sales_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_stock_balances" ADD CONSTRAINT "warehouse_stock_balances_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_stock_balances" ADD CONSTRAINT "warehouse_stock_balances_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_stock_ledger" ADD CONSTRAINT "warehouse_stock_ledger_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_stock_ledger" ADD CONSTRAINT "warehouse_stock_ledger_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_stock_ledger" ADD CONSTRAINT "warehouse_stock_ledger_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slip_items" ADD CONSTRAINT "delivery_slip_items_delivery_slip_id_delivery_slips_id_fk" FOREIGN KEY ("delivery_slip_id") REFERENCES "public"."delivery_slips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slip_items" ADD CONSTRAINT "delivery_slip_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_purchase_request_id_purchase_requests_id_fk" FOREIGN KEY ("purchase_request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_target_department_id_departments_id_fk" FOREIGN KEY ("target_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_slips" ADD CONSTRAINT "delivery_slips_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_return_request_items" ADD CONSTRAINT "dept_return_request_items_return_request_id_dept_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."dept_return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_return_request_items" ADD CONSTRAINT "dept_return_request_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_return_requests" ADD CONSTRAINT "dept_return_requests_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_return_requests" ADD CONSTRAINT "dept_return_requests_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dept_return_requests" ADD CONSTRAINT "dept_return_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_handed_over_by_users_id_fk" FOREIGN KEY ("handed_over_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_purchase_request_item_id_purchase_request_items_id_fk" FOREIGN KEY ("purchase_request_item_id") REFERENCES "public"."purchase_request_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_partners_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_purchase_request_id_purchase_requests_id_fk" FOREIGN KEY ("purchase_request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_sales_rep_id_users_id_fk" FOREIGN KEY ("sales_rep_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_sales_rep_id_users_id_fk" FOREIGN KEY ("sales_rep_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD CONSTRAINT "sales_pipeline_activities_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD CONSTRAINT "sales_pipeline_activities_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD CONSTRAINT "sales_pipeline_activities_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_pipeline_activities" ADD CONSTRAINT "sales_pipeline_activities_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_records" ADD CONSTRAINT "qc_records_production_order_id_production_orders_id_fk" FOREIGN KEY ("production_order_id") REFERENCES "public"."production_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_records" ADD CONSTRAINT "qc_records_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_records" ADD CONSTRAINT "qc_records_inspected_by_users_id_fk" FOREIGN KEY ("inspected_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_records" ADD CONSTRAINT "qc_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD CONSTRAINT "rd_project_steps_rd_project_id_rd_projects_id_fk" FOREIGN KEY ("rd_project_id") REFERENCES "public"."rd_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD CONSTRAINT "rd_project_steps_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD CONSTRAINT "rd_projects_lead_user_id_users_id_fk" FOREIGN KEY ("lead_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD CONSTRAINT "rd_projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_qc_inspections" ADD CONSTRAINT "rma_qc_inspections_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_qc_inspections" ADD CONSTRAINT "rma_qc_inspections_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_qc_inspections" ADD CONSTRAINT "rma_qc_inspections_inspected_by_users_id_fk" FOREIGN KEY ("inspected_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_qc_inspections" ADD CONSTRAINT "rma_qc_inspections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_feasibility_reviews" ADD CONSTRAINT "app_feasibility_reviews_rd_project_id_rd_projects_id_fk" FOREIGN KEY ("rd_project_id") REFERENCES "public"."rd_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_feasibility_reviews" ADD CONSTRAINT "app_feasibility_reviews_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_demo_product_id_products_id_fk" FOREIGN KEY ("demo_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_assigned_app_id_users_id_fk" FOREIGN KEY ("assigned_app_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_plan_approved_by_users_id_fk" FOREIGN KEY ("plan_approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_tickets" ADD CONSTRAINT "app_tickets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_ledgers" ADD CONSTRAINT "debt_ledgers_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_ledgers" ADD CONSTRAINT "debt_ledgers_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_delivery_slip_id_delivery_slips_id_fk" FOREIGN KEY ("delivery_slip_id") REFERENCES "public"."delivery_slips"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_contracts" ADD CONSTRAINT "legal_contracts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_product_registrations" ADD CONSTRAINT "legal_product_registrations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_product_registrations" ADD CONSTRAINT "legal_product_registrations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_product_registrations" ADD CONSTRAINT "legal_product_registrations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_alert_id_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."alerts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_debt_ledger_id_debt_ledgers_id_fk" FOREIGN KEY ("debt_ledger_id") REFERENCES "public"."debt_ledgers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_code_uq" ON "departments" USING btree (UPPER(TRIM("code")));--> statement-breakpoint
CREATE UNIQUE INDEX "file_attachments_storage_key_uq" ON "file_attachments" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "file_attachments_entity_idx" ON "file_attachments" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "locations_code_uq" ON "locations" USING btree (UPPER(TRIM("code")));--> statement-breakpoint
CREATE UNIQUE INDEX "permissions_code_uq" ON "permissions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_code_uq" ON "roles" USING btree (UPPER(TRIM("code")));--> statement-breakpoint
CREATE UNIQUE INDEX "user_roles_user_role_dept_uq" ON "user_roles" USING btree ("user_id","role_id","department_id");--> statement-breakpoint
CREATE INDEX "user_roles_user_idx" ON "user_roles" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_sessions_token_hash_uq" ON "user_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "user_sessions_user_idx" ON "user_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_uq" ON "users" USING btree (LOWER(TRIM("username")));--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (LOWER(TRIM("email")));--> statement-breakpoint
CREATE UNIQUE INDEX "dept_mat_bal_key_uq" ON "dept_material_balances" USING btree ("department_id","product_id",UPPER(TRIM("lot_code_norm")));--> statement-breakpoint
CREATE INDEX "dept_mat_ledger_dept_idx" ON "dept_material_ledger" USING btree ("department_id","product_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dept_stocktake_period_dept_uq" ON "dept_monthly_stocktakes" USING btree ("period_yyyymm","department_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partners_code_norm_uq" ON "partners" USING btree (UPPER(TRIM("code")));--> statement-breakpoint
CREATE INDEX "partners_type_idx" ON "partners" USING btree ("partner_type");--> statement-breakpoint
CREATE UNIQUE INDEX "products_sku_norm_uq" ON "products" USING btree (UPPER(TRIM("sku")));--> statement-breakpoint
CREATE INDEX "products_group_idx" ON "products" USING btree ("item_group");--> statement-breakpoint
CREATE UNIQUE INDEX "wh_stock_bal_key_uq" ON "warehouse_stock_balances" USING btree ("product_id","location_id",UPPER(TRIM("lot_code_norm")),UPPER(TRIM("serial_no_norm")));--> statement-breakpoint
CREATE INDEX "wh_ledger_product_idx" ON "warehouse_stock_ledger" USING btree ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "wh_ledger_ref_idx" ON "warehouse_stock_ledger" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_slips_code_uq" ON "delivery_slips" USING btree ("code");--> statement-breakpoint
CREATE INDEX "delivery_slips_type_status_idx" ON "delivery_slips" USING btree ("slip_type","status");--> statement-breakpoint
CREATE UNIQUE INDEX "dept_return_requests_code_uq" ON "dept_return_requests" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipts_code_uq" ON "goods_receipts" USING btree ("code");--> statement-breakpoint
CREATE INDEX "goods_receipts_type_status_idx" ON "goods_receipts" USING btree ("receipt_type","status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_code_uq" ON "purchase_orders" USING btree ("code");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_idx" ON "purchase_orders" USING btree ("supplier_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requests_code_uq" ON "purchase_requests" USING btree ("code");--> statement-breakpoint
CREATE INDEX "purchase_requests_dept_status_idx" ON "purchase_requests" USING btree ("department_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "quotations_code_uq" ON "quotations" USING btree ("code");--> statement-breakpoint
CREATE INDEX "quotations_partner_idx" ON "quotations" USING btree ("partner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_code_uq" ON "sales_orders" USING btree ("code");--> statement-breakpoint
CREATE INDEX "sales_orders_partner_idx" ON "sales_orders" USING btree ("partner_id","created_at");--> statement-breakpoint
CREATE INDEX "sales_orders_type_status_idx" ON "sales_orders" USING btree ("order_type","fulfillment_status");--> statement-breakpoint
CREATE UNIQUE INDEX "production_orders_code_uq" ON "production_orders" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "production_orders_lot_uq" ON "production_orders" USING btree (UPPER(TRIM("auto_lot_code")));--> statement-breakpoint
CREATE UNIQUE INDEX "qc_records_code_uq" ON "qc_records" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "rd_proj_step_uq" ON "rd_project_steps" USING btree ("rd_project_id","step_no");--> statement-breakpoint
CREATE INDEX "rd_proj_steps_proj_idx" ON "rd_project_steps" USING btree ("rd_project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rd_projects_code_uq" ON "rd_projects" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "rma_qc_code_uq" ON "rma_qc_inspections" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_active_dedup_uq" ON "alerts" USING btree ("dedup_key") WHERE "alerts"."status" IN ('ACTIVE', 'ESCALATED');--> statement-breakpoint
CREATE INDEX "alerts_status_code_idx" ON "alerts" USING btree ("status","alert_code");--> statement-breakpoint
CREATE UNIQUE INDEX "app_tickets_code_uq" ON "app_tickets" USING btree ("code");--> statement-breakpoint
CREATE INDEX "app_tickets_type_status_idx" ON "app_tickets" USING btree ("ticket_type","status");--> statement-breakpoint
CREATE UNIQUE INDEX "debt_ledgers_source_uq" ON "debt_ledgers" USING btree ("debt_type","source_type","source_id");--> statement-breakpoint
CREATE INDEX "debt_ledgers_partner_idx" ON "debt_ledgers" USING btree ("partner_id","payment_status","overdue_status");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_code_uq" ON "invoices" USING btree ("code");--> statement-breakpoint
CREATE INDEX "invoices_pg_idx" ON "invoices" USING btree ("delivery_slip_id");--> statement-breakpoint
CREATE INDEX "invoices_po_idx" ON "invoices" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_contracts_code_uq" ON "legal_contracts" USING btree ("code");--> statement-breakpoint
CREATE INDEX "legal_contracts_status_exp_idx" ON "legal_contracts" USING btree ("review_status","expiry_date");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_prod_reg_code_uq" ON "legal_product_registrations" USING btree ("code");--> statement-breakpoint
CREATE INDEX "legal_prod_reg_product_idx" ON "legal_product_registrations" USING btree ("product_id","expiry_date");--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "notifications" USING btree ("user_id","is_read","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_code_uq" ON "payments" USING btree ("code");--> statement-breakpoint
CREATE INDEX "payments_debt_idx" ON "payments" USING btree ("debt_ledger_id","status");