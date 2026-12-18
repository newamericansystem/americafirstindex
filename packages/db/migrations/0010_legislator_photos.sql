ALTER TABLE "state_legislators" ADD COLUMN "photo_path" text;--> statement-breakpoint
ALTER TABLE "state_legislators" ADD COLUMN "photo_source" text;--> statement-breakpoint
ALTER TABLE "state_legislators" ADD COLUMN "photo_checked_at" timestamp with time zone;