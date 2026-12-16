CREATE TYPE "public"."boundary_type" AS ENUM('state', 'cd', 'sldu', 'sldl', 'county', 'vtd');--> statement-breakpoint
CREATE TABLE "boundaries" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" "boundary_type" NOT NULL,
	"state" char(2) NOT NULL,
	"key" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"county" char(5),
	"source" text NOT NULL,
	"vintage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zip_boundaries" (
	"zip" char(5) NOT NULL,
	"type" "boundary_type" NOT NULL,
	"boundary_key" text NOT NULL,
	"share" numeric(5, 4) NOT NULL,
	CONSTRAINT "zip_boundaries_zip_type_boundary_key_pk" PRIMARY KEY("zip","type","boundary_key")
);
--> statement-breakpoint
CREATE TABLE "zip_codes" (
	"zip" char(5) PRIMARY KEY NOT NULL,
	"state" char(2) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "boundaries_type_key_uq" ON "boundaries" USING btree ("type","key");--> statement-breakpoint
CREATE INDEX "boundaries_type_state_idx" ON "boundaries" USING btree ("type","state");--> statement-breakpoint
ALTER TABLE "boundaries" ADD COLUMN "geom" geometry(MultiPolygon, 4326) NOT NULL;--> statement-breakpoint
CREATE INDEX "boundaries_geom_gix" ON "boundaries" USING gist ("geom");--> statement-breakpoint
ALTER TABLE "zip_codes" ADD COLUMN "centroid" geometry(Point, 4326) NOT NULL;--> statement-breakpoint
ALTER TABLE "zip_codes" ADD COLUMN "geom" geometry(MultiPolygon, 4326) NOT NULL;--> statement-breakpoint
CREATE INDEX "zip_codes_geom_gix" ON "zip_codes" USING gist ("geom");
