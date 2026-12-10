CREATE TYPE "public"."content_status" AS ENUM('draft', 'published', 'archived');--> statement-breakpoint
CREATE TYPE "public"."office_level" AS ENUM('us_house', 'us_senate', 'governor', 'state_senate', 'state_house', 'statewide', 'local');--> statement-breakpoint
CREATE TYPE "public"."race_status" AS ENUM('active', 'won_primary', 'won_general', 'lost', 'withdrawn');--> statement-breakpoint
CREATE TABLE "endorsements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_level" "office_level" DEFAULT 'us_house' NOT NULL,
	"state" char(2) NOT NULL,
	"district" text,
	"dist_key" text,
	"election_cycle" integer NOT NULL,
	"candidate_name" text NOT NULL,
	"party" text,
	"role_label" text,
	"bio" text,
	"race_status" "race_status" DEFAULT 'active' NOT NULL,
	"photo_path" text,
	"photo_alt" text,
	"website_url" text,
	"donate_url" text,
	"volunteer_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rating_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chamber" "chamber" DEFAULT 'house' NOT NULL,
	"label" text NOT NULL,
	"methodology_note" text,
	"source_filename" text,
	"source_blob_path" text,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ratings" (
	"period_id" uuid NOT NULL,
	"dist_key" text NOT NULL,
	"bioguide_id" text,
	"role_label" text,
	"immigration" smallint,
	"economy" smallint,
	"social" smallint,
	"foreign" smallint,
	"aggregate" numeric(6, 4),
	"adjustment" numeric(6, 4),
	"final" numeric(6, 4),
	CONSTRAINT "ratings_period_id_dist_key_pk" PRIMARY KEY("period_id","dist_key")
);
--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_period_id_rating_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."rating_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_bioguide_id_members_bioguide_id_fk" FOREIGN KEY ("bioguide_id") REFERENCES "public"."members"("bioguide_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "endorsements_status_idx" ON "endorsements" USING btree ("status","election_cycle");--> statement-breakpoint
CREATE UNIQUE INDEX "endorsements_published_house_uq" ON "endorsements" USING btree ("dist_key","election_cycle") WHERE "endorsements"."status" = 'published' AND "endorsements"."office_level" = 'us_house';--> statement-breakpoint
CREATE INDEX "ratings_bioguide_idx" ON "ratings" USING btree ("bioguide_id");