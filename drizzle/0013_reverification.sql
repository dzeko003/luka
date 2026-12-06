ALTER TABLE "kb_corrections" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_entities" ADD COLUMN "verified_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_entities" ADD COLUMN "checked_at" timestamp;--> statement-breakpoint
CREATE INDEX "kb_checked_idx" ON "kb_entities" USING btree ("checked_at");--> statement-breakpoint
UPDATE "kb_entities" SET "verified_at" = "updated_at";
