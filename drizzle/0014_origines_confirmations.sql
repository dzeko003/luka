CREATE TABLE "kb_sightings" (
	"entity_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "kb_sightings_entity_id_origin_pk" PRIMARY KEY("entity_id","origin")
);
--> statement-breakpoint
ALTER TABLE "kb_sightings" ADD CONSTRAINT "kb_sightings_entity_id_kb_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."kb_entities"("id") ON DELETE cascade ON UPDATE no action;