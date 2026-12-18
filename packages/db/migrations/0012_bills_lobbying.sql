CREATE TABLE "bill_sponsors" (
	"bill_id" text NOT NULL,
	"person_kind" text NOT NULL,
	"person_id" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "bill_sponsors_bill_id_person_kind_person_id_pk" PRIMARY KEY("bill_id","person_kind","person_id")
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" text PRIMARY KEY NOT NULL,
	"jurisdiction" text NOT NULL,
	"session" text NOT NULL,
	"identifier" text NOT NULL,
	"title" text NOT NULL,
	"subjects" text[],
	"introduced_date" date,
	"latest_action_text" text,
	"latest_action_date" date,
	"url" text,
	"source" text NOT NULL,
	"source_id" text,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_cursors" (
	"name" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracked_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"position" text,
	"issue_tags" text[],
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lda_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filing_uuid" text NOT NULL,
	"item_index" integer NOT NULL,
	"filing_type" text,
	"registrant_id" integer NOT NULL,
	"client_id" integer NOT NULL,
	"year" integer NOT NULL,
	"period" text NOT NULL,
	"issue_code" text NOT NULL,
	"description" text,
	"bill_ids" text[],
	"filing_url" text NOT NULL,
	"posted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "lda_clients" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lda_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filing_uuid" text NOT NULL,
	"item_index" integer NOT NULL,
	"filing_type" text,
	"year" integer,
	"period" text,
	"registrant_id" integer,
	"lobbyist_id" integer,
	"contributor_name" text NOT NULL,
	"payee_name" text,
	"honoree_name" text,
	"contribution_type" text,
	"amount" numeric(12, 2) NOT NULL,
	"date" date,
	"filing_url" text NOT NULL,
	"posted_at" timestamp with time zone,
	"superseded" boolean DEFAULT false NOT NULL,
	"bioguide_id" text,
	"match_method" text,
	"match_status" text DEFAULT 'unmatched' NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lda_registrants" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_committees" (
	"bioguide_id" text NOT NULL,
	"fec_committee_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"designation" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_committees_bioguide_id_fec_committee_id_pk" PRIMARY KEY("bioguide_id","fec_committee_id")
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "nickname" text;--> statement-breakpoint
ALTER TABLE "bill_sponsors" ADD CONSTRAINT "bill_sponsors_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_bills" ADD CONSTRAINT "tracked_bills_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_sponsors_person_idx" ON "bill_sponsors" USING btree ("person_kind","person_id");--> statement-breakpoint
CREATE INDEX "bills_juris_action_idx" ON "bills" USING btree ("jurisdiction","latest_action_date");--> statement-breakpoint
CREATE INDEX "bills_source_id_idx" ON "bills" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_bills_bill_uq" ON "tracked_bills" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "tracked_bills_status_idx" ON "tracked_bills" USING btree ("status","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "lda_act_filing_item_uq" ON "lda_activities" USING btree ("filing_uuid","item_index");--> statement-breakpoint
CREATE INDEX "lda_act_registrant_idx" ON "lda_activities" USING btree ("registrant_id","year");--> statement-breakpoint
CREATE INDEX "lda_act_client_idx" ON "lda_activities" USING btree ("client_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "lda_contrib_filing_item_uq" ON "lda_contributions" USING btree ("filing_uuid","item_index");--> statement-breakpoint
CREATE INDEX "lda_contrib_member_idx" ON "lda_contributions" USING btree ("bioguide_id","match_status","date");--> statement-breakpoint
CREATE INDEX "lda_contrib_status_idx" ON "lda_contributions" USING btree ("match_status","date");--> statement-breakpoint
CREATE INDEX "member_committees_norm_idx" ON "member_committees" USING btree ("normalized_name");