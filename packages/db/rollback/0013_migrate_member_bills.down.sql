-- Manual rollback of 0013_migrate_member_bills (not run by the migrator). Recreates member_bills from the federal
-- sponsor rows in bills + bill_sponsors. Run it, then revert the step 9b code and delete the 0013 row from
-- drizzle.__drizzle_migrations. Delete this file once step 9b is verified in prod.
BEGIN;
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
ALTER TABLE "member_bills" ADD CONSTRAINT "member_bills_bioguide_id_members_bioguide_id_fk" FOREIGN KEY ("bioguide_id") REFERENCES "public"."members"("bioguide_id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "member_bills_intro_idx" ON "member_bills" USING btree ("bioguide_id","introduced_date");
INSERT INTO "member_bills" ("bioguide_id", "congress", "bill_type", "bill_number", "title", "introduced_date",
                            "latest_action_text", "latest_action_date", "url", "created_at", "updated_at")
SELECT s.person_id, split_part(b.id, '-', 2)::int, upper(split_part(b.id, '-', 3)), split_part(b.id, '-', 4),
       b.title, b.introduced_date, b.latest_action_text, b.latest_action_date, b.url, b.created_at, b.updated_at
FROM "bill_sponsors" s
JOIN "bills" b ON b.id = s.bill_id
JOIN "members" m ON m.bioguide_id = s.person_id
WHERE b.jurisdiction = 'us' AND s.person_kind = 'member' AND s.role = 'sponsor';
COMMIT;
