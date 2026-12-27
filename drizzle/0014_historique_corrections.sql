ALTER TABLE "kb_corrections" DROP CONSTRAINT "kb_corrections_entity_id_kb_entities_id_fk";
--> statement-breakpoint
ALTER TABLE "kb_corrections" ALTER COLUMN "entity_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_corrections" ADD COLUMN "entity_type" text;--> statement-breakpoint
ALTER TABLE "kb_corrections" ADD COLUMN "entity_name" text;--> statement-breakpoint
UPDATE "kb_corrections" k SET "entity_type" = e."type", "entity_name" = e."name" FROM "kb_entities" e WHERE e."id" = k."entity_id";--> statement-breakpoint
ALTER TABLE "kb_corrections" ALTER COLUMN "entity_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_corrections" ALTER COLUMN "entity_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_corrections" ADD COLUMN "removed_id" uuid;--> statement-breakpoint
ALTER TABLE "kb_corrections" ADD CONSTRAINT "kb_corrections_removed_id_kb_removed_id_fk" FOREIGN KEY ("removed_id") REFERENCES "public"."kb_removed"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_corrections" ADD CONSTRAINT "kb_corrections_entity_id_kb_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."kb_entities"("id") ON DELETE set null ON UPDATE no action;
