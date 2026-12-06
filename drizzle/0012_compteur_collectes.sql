CREATE TABLE "collecte_starts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text DEFAULT 'collecte' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "collecte_starts" ADD CONSTRAINT "collecte_starts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collecte_starts_user_idx" ON "collecte_starts" USING btree ("user_id","created_at");--> statement-breakpoint
-- Les collectes déjà lancées aujourd'hui (et hier, pour les fuseaux) comptent dans la limite dès la mise en ligne
INSERT INTO "collecte_starts" ("user_id", "kind", "created_at") SELECT "user_id", "kind", "created_at" FROM "collectes" WHERE "created_at" > now() - interval '2 days';
