-- Step 9b: sponsored bills move from member_bills into the shared bills + bill_sponsors tables.
-- Rollback script (keep until this step is verified in prod): packages/db/rollback/0013_migrate_member_bills.down.sql
INSERT INTO "bills" ("id", "jurisdiction", "session", "identifier", "title", "introduced_date", "latest_action_text",
                     "latest_action_date", "url", "source", "synced_at", "created_at", "updated_at")
SELECT DISTINCT ON (mb.congress, mb.bill_type, mb.bill_number)
  'us-' || mb.congress || '-' || lower(mb.bill_type) || '-' || mb.bill_number,
  'us',
  mb.congress::text,
  CASE upper(mb.bill_type)
    WHEN 'HR' THEN 'H.R.' WHEN 'S' THEN 'S.' WHEN 'HRES' THEN 'H.Res.' WHEN 'SRES' THEN 'S.Res.'
    WHEN 'HJRES' THEN 'H.J.Res.' WHEN 'SJRES' THEN 'S.J.Res.' WHEN 'HCONRES' THEN 'H.Con.Res.'
    WHEN 'SCONRES' THEN 'S.Con.Res.' ELSE upper(mb.bill_type)
  END || ' ' || mb.bill_number,
  mb.title, mb.introduced_date, mb.latest_action_text, mb.latest_action_date, mb.url, 'congress',
  mb.updated_at, mb.created_at, mb.updated_at
FROM "member_bills" mb
ORDER BY mb.congress, mb.bill_type, mb.bill_number, mb.latest_action_date DESC NULLS LAST, mb.updated_at DESC
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "bill_sponsors" ("bill_id", "person_kind", "person_id", "role")
SELECT 'us-' || congress || '-' || lower(bill_type) || '-' || bill_number, 'member', bioguide_id, 'sponsor'
FROM "member_bills"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Due again so the next syncMemberBills also stores cosponsored legislation.
UPDATE "members" SET "bills_synced_at" = NULL;
--> statement-breakpoint
DROP TABLE "member_bills" CASCADE;
