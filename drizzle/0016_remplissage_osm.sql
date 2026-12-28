CREATE TABLE "kb_seeds" (
	"city" text NOT NULL,
	"category" text NOT NULL,
	"seeded_at" timestamp,
	"found" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "kb_seeds_city_category_pk" PRIMARY KEY("city","category")
);
