-- The photo job now completes incomplete certificate chains, sends a user agent and accepts larger files, so photos
-- that failed before are due again at the next run instead of after the usual week.
UPDATE "state_legislators" SET "photo_checked_at" = NULL WHERE "photo_source" IS DISTINCT FROM "image_url";
