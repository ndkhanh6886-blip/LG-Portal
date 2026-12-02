ALTER TABLE "products" ADD COLUMN "manufacturer" varchar(160);--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "origin_country" varchar(100);--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "warranty_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "standard_accessories" text;