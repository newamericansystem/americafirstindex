CREATE TABLE "local_officials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" char(2) NOT NULL,
	"county_key" text,
	"office_title" text NOT NULL,
	"office_category" text,
	"name" text NOT NULL,
	"party" text,
	"term_ends" date,
	"next_election_date" date,
	"website_url" text,
	"image_url" text,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "state_legislators" (
	"id" text PRIMARY KEY NOT NULL,
	"state" char(2) NOT NULL,
	"chamber" text NOT NULL,
	"district" text NOT NULL,
	"boundary_key" text,
	"name" text NOT NULL,
	"party" text,
	"email" text,
	"phone" text,
	"district_phone" text,
	"image_url" text,
	"website_url" text,
	"is_current" boolean DEFAULT true NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "local_officials_county_idx" ON "local_officials" USING btree ("county_key","status");--> statement-breakpoint
CREATE INDEX "local_officials_state_idx" ON "local_officials" USING btree ("state","status");--> statement-breakpoint
CREATE INDEX "state_leg_boundary_idx" ON "state_legislators" USING btree ("boundary_key");--> statement-breakpoint
CREATE INDEX "state_leg_state_idx" ON "state_legislators" USING btree ("state","chamber");