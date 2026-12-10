CREATE TYPE "public"."chamber" AS ENUM('house', 'senate');--> statement-breakpoint
CREATE TABLE "member_bills" (
	"bioguide_id" text NOT NULL,
	"congress" integer NOT NULL,
	"bill_type" text NOT NULL,
	"bill_number" text NOT NULL,
	"title" text NOT NULL,
	"introduced_date" date,
	"latest_action_text" text,
	"latest_action_date" date,
	"url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_bills_bioguide_id_congress_bill_type_bill_number_pk" PRIMARY KEY("bioguide_id","congress","bill_type","bill_number")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"bioguide_id" text PRIMARY KEY NOT NULL,
	"full_name" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"party" text,
	"state" char(2) NOT NULL,
	"district" integer,
	"dist_key" text,
	"chamber" "chamber" NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"image_url" text,
	"official_url" text,
	"phone" text,
	"office_address" text,
	"term_start_year" integer,
	"congress_gov_url" text,
	"raw" jsonb,
	"detail_synced_at" timestamp with time zone,
	"bills_synced_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "member_bills" ADD CONSTRAINT "member_bills_bioguide_id_members_bioguide_id_fk" FOREIGN KEY ("bioguide_id") REFERENCES "public"."members"("bioguide_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_bills_intro_idx" ON "member_bills" USING btree ("bioguide_id","introduced_date");--> statement-breakpoint
CREATE INDEX "members_dist_key_idx" ON "members" USING btree ("dist_key");--> statement-breakpoint
CREATE INDEX "members_state_chamber_idx" ON "members" USING btree ("state","chamber");--> statement-breakpoint
CREATE UNIQUE INDEX "members_current_house_dist_uq" ON "members" USING btree ("dist_key") WHERE "members"."is_current" AND "members"."chamber" = 'house';