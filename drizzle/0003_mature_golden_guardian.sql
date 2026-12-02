CREATE TABLE "qc_protocol_parameters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"protocol_id" uuid NOT NULL,
	"seq_no" integer NOT NULL,
	"stage_group" varchar(16) NOT NULL,
	"parameter_name" text NOT NULL,
	"test_method" text NOT NULL,
	"eval_type" varchar(16) DEFAULT 'NUMERIC_RANGE' NOT NULL,
	"min_value" numeric(18, 4),
	"max_value" numeric(18, 4),
	"unit" varchar(32) DEFAULT '',
	"is_critical" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qc_record_measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"qc_record_id" uuid NOT NULL,
	"parameter_id" uuid,
	"stage_group" varchar(16) NOT NULL,
	"parameter_name" text NOT NULL,
	"spec_display" text NOT NULL,
	"measured_value" text NOT NULL,
	"result" varchar(8) NOT NULL,
	"is_critical" boolean DEFAULT true NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "qc_test_protocols" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"protocol_code" varchar(64) NOT NULL,
	"protocol_version" varchar(24) DEFAULT 'V1.0' NOT NULL,
	"title" text NOT NULL,
	"standard_ref" text DEFAULT 'ISO 13485 / IEC 61010-1' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_ticket_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"step_name" text NOT NULL,
	"owner_role" varchar(32) NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"review_decision" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"step_payload_json" text,
	"summary" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"completed_by" uuid,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "qc_protocol_parameters" ADD CONSTRAINT "qc_protocol_parameters_protocol_id_qc_test_protocols_id_fk" FOREIGN KEY ("protocol_id") REFERENCES "public"."qc_test_protocols"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_record_measurements" ADD CONSTRAINT "qc_record_measurements_qc_record_id_qc_records_id_fk" FOREIGN KEY ("qc_record_id") REFERENCES "public"."qc_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_record_measurements" ADD CONSTRAINT "qc_record_measurements_parameter_id_qc_protocol_parameters_id_fk" FOREIGN KEY ("parameter_id") REFERENCES "public"."qc_protocol_parameters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_test_protocols" ADD CONSTRAINT "qc_test_protocols_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_test_protocols" ADD CONSTRAINT "qc_test_protocols_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_ticket_steps" ADD CONSTRAINT "app_ticket_steps_ticket_id_app_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."app_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_ticket_steps" ADD CONSTRAINT "app_ticket_steps_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_ticket_steps" ADD CONSTRAINT "app_ticket_steps_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "qc_proto_params_proto_idx" ON "qc_protocol_parameters" USING btree ("protocol_id","seq_no");--> statement-breakpoint
CREATE INDEX "qc_meas_record_idx" ON "qc_record_measurements" USING btree ("qc_record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "qc_protocols_active_prod_uq" ON "qc_test_protocols" USING btree ("product_id") WHERE "qc_test_protocols"."is_active" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "app_ticket_step_uq" ON "app_ticket_steps" USING btree ("ticket_id","step_no");--> statement-breakpoint
CREATE INDEX "app_ticket_steps_ticket_idx" ON "app_ticket_steps" USING btree ("ticket_id");