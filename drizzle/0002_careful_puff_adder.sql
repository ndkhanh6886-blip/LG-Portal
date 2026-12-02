CREATE TABLE "device_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"cert_type" varchar(8) NOT NULL,
	"qc_record_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_code" varchar(80) NOT NULL,
	"serial_no" varchar(80) DEFAULT '' NOT NULL,
	"manufacture_date" date NOT NULL,
	"origin_country" varchar(64) DEFAULT 'Vietnam' NOT NULL,
	"standard_applied" text DEFAULT 'ISO 13485:2016 / TCCS Loc Giang Science' NOT NULL,
	"status" varchar(16) DEFAULT 'ISSUED' NOT NULL,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD COLUMN "review_decision" varchar(24) DEFAULT 'PENDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD COLUMN "target_product_id" uuid;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD COLUMN "transfer_status" varchar(24) DEFAULT 'NOT_READY' NOT NULL;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD COLUMN "transfer_checklist_json" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "device_certificates" ADD CONSTRAINT "device_certificates_qc_record_id_qc_records_id_fk" FOREIGN KEY ("qc_record_id") REFERENCES "public"."qc_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_certificates" ADD CONSTRAINT "device_certificates_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_certificates" ADD CONSTRAINT "device_certificates_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_certs_code_uq" ON "device_certificates" USING btree ("code");--> statement-breakpoint
CREATE INDEX "device_certs_qc_idx" ON "device_certificates" USING btree ("qc_record_id");--> statement-breakpoint
ALTER TABLE "rd_project_steps" ADD CONSTRAINT "rd_project_steps_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rd_projects" ADD CONSTRAINT "rd_projects_target_product_id_products_id_fk" FOREIGN KEY ("target_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;