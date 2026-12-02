CREATE TABLE "calibration_instruments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"name" text NOT NULL,
	"model" varchar(120),
	"serial_no" varchar(80) NOT NULL,
	"measurement_range" varchar(160),
	"calibration_cert_no" varchar(120),
	"calibration_lab" varchar(160),
	"last_calibrated_date" date,
	"next_calibration_date" date NOT NULL,
	"location_name" varchar(120),
	"status" varchar(24) DEFAULT 'VALID' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iqc_inspections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"goods_receipt_id" uuid,
	"purchase_order_id" uuid,
	"supplier_id" uuid,
	"product_id" uuid NOT NULL,
	"lot_code" varchar(80) NOT NULL,
	"received_qty" numeric(18, 4) NOT NULL,
	"sampled_qty" numeric(18, 4) NOT NULL,
	"passed_qty" numeric(18, 4) NOT NULL,
	"failed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"supplier_coa_verified" boolean DEFAULT true NOT NULL,
	"decision" varchar(24) DEFAULT 'RELEASED' NOT NULL,
	"notes" text,
	"inspected_by" uuid NOT NULL,
	"inspected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "iqc_qty_pos_chk" CHECK ("iqc_inspections"."received_qty" > 0 AND "iqc_inspections"."sampled_qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "ncr_capa_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"source_type" varchar(24) NOT NULL,
	"source_ref_code" varchar(64),
	"product_id" uuid,
	"lot_code" varchar(80),
	"serial_no" varchar(80),
	"severity" varchar(16) DEFAULT 'MAJOR' NOT NULL,
	"defect_description" text NOT NULL,
	"disposition" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"root_cause" text,
	"corrective_action" text,
	"preventive_action" text,
	"effectiveness_check" text,
	"due_date" date,
	"status" varchar(24) DEFAULT 'OPEN' NOT NULL,
	"owner_id" uuid NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qms_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_code" varchar(48) NOT NULL,
	"doc_type" varchar(24) NOT NULL,
	"title" text NOT NULL,
	"revision" varchar(16) DEFAULT 'Rev 1.0' NOT NULL,
	"department_id" uuid,
	"product_id" uuid,
	"effective_date" date,
	"next_review_date" date,
	"status" varchar(24) DEFAULT 'DRAFT' NOT NULL,
	"summary" text,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calibration_instruments" ADD CONSTRAINT "calibration_instruments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iqc_inspections" ADD CONSTRAINT "iqc_inspections_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iqc_inspections" ADD CONSTRAINT "iqc_inspections_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iqc_inspections" ADD CONSTRAINT "iqc_inspections_supplier_id_partners_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iqc_inspections" ADD CONSTRAINT "iqc_inspections_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iqc_inspections" ADD CONSTRAINT "iqc_inspections_inspected_by_users_id_fk" FOREIGN KEY ("inspected_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_capa_records" ADD CONSTRAINT "ncr_capa_records_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_capa_records" ADD CONSTRAINT "ncr_capa_records_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_capa_records" ADD CONSTRAINT "ncr_capa_records_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qms_documents" ADD CONSTRAINT "qms_documents_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qms_documents" ADD CONSTRAINT "qms_documents_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qms_documents" ADD CONSTRAINT "qms_documents_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qms_documents" ADD CONSTRAINT "qms_documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cal_inst_code_uq" ON "calibration_instruments" USING btree ("code");--> statement-breakpoint
CREATE INDEX "cal_inst_next_date_idx" ON "calibration_instruments" USING btree ("next_calibration_date");--> statement-breakpoint
CREATE UNIQUE INDEX "iqc_insp_code_uq" ON "iqc_inspections" USING btree ("code");--> statement-breakpoint
CREATE INDEX "iqc_insp_product_lot_idx" ON "iqc_inspections" USING btree ("product_id","lot_code");--> statement-breakpoint
CREATE UNIQUE INDEX "ncr_capa_code_uq" ON "ncr_capa_records" USING btree ("code");--> statement-breakpoint
CREATE INDEX "ncr_capa_status_idx" ON "ncr_capa_records" USING btree ("status","severity");--> statement-breakpoint
CREATE UNIQUE INDEX "qms_doc_code_rev_uq" ON "qms_documents" USING btree ("doc_code","revision");--> statement-breakpoint
CREATE INDEX "qms_doc_status_idx" ON "qms_documents" USING btree ("status","doc_type");