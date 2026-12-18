CREATE TYPE "public"."deadline_kind" AS ENUM('registration', 'registration_online', 'registration_mail', 'registration_in_person', 'absentee_request', 'mail_ballot_return', 'early_voting_start', 'early_voting_end', 'election_day');--> statement-breakpoint
CREATE TYPE "public"."election_kind" AS ENUM('primary', 'primary_runoff', 'general', 'general_runoff', 'special', 'municipal', 'other');--> statement-breakpoint
CREATE TYPE "public"."email_status" AS ENUM('queued', 'sending', 'sent', 'delivered', 'suppressed', 'skipped', 'failed', 'bounced');--> statement-breakpoint
CREATE TABLE "election_deadlines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"election_id" uuid NOT NULL,
	"kind" "deadline_kind" NOT NULL,
	"date" date NOT NULL,
	"time_note" text,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "elections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" char(2) NOT NULL,
	"name" text NOT NULL,
	"kind" "election_kind" NOT NULL,
	"election_date" date NOT NULL,
	"cycle" integer NOT NULL,
	"scope" text DEFAULT 'statewide' NOT NULL,
	"boundary_keys" text[],
	"description" text,
	"info_url" text,
	"source_url" text,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"to_email" "citext",
	"category" text NOT NULL,
	"template" text NOT NULL,
	"template_data" jsonb,
	"campaign_id" uuid,
	"dedupe_key" text,
	"status" "email_status" DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_messages_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
ALTER TABLE "election_deadlines" ADD CONSTRAINT "election_deadlines_election_id_elections_id_fk" FOREIGN KEY ("election_id") REFERENCES "public"."elections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "election_deadline_uq" ON "election_deadlines" USING btree ("election_id","kind");--> statement-breakpoint
CREATE INDEX "deadline_date_idx" ON "election_deadlines" USING btree ("date");--> statement-breakpoint
CREATE INDEX "elections_state_date_idx" ON "elections" USING btree ("state","election_date");--> statement-breakpoint
CREATE INDEX "email_messages_status_idx" ON "email_messages" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "email_messages_provider_idx" ON "email_messages" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "email_messages_campaign_idx" ON "email_messages" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "email_messages_user_idx" ON "email_messages" USING btree ("user_id");