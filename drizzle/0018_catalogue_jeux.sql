ALTER TABLE "public_datasets" ADD COLUMN "theme" text;--> statement-breakpoint
ALTER TABLE "public_datasets" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "public_datasets" ADD COLUMN "downloads" integer DEFAULT 0 NOT NULL;