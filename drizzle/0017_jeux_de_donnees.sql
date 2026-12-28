CREATE TABLE "public_datasets" (
	"position" integer PRIMARY KEY NOT NULL,
	"request" text NOT NULL,
	"collecte_id" uuid,
	"launched_at" timestamp,
	"tried_at" timestamp,
	"error" text,
	"slug" text,
	"published_at" timestamp,
	"published_by" text,
	CONSTRAINT "public_datasets_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "public_datasets" ADD CONSTRAINT "public_datasets_collecte_id_collectes_id_fk" FOREIGN KEY ("collecte_id") REFERENCES "public"."collectes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_datasets" ADD CONSTRAINT "public_datasets_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;