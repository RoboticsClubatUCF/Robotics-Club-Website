-- The site moves to one project per build. What officers decided on ORGANIZE becomes the
-- project's own status, name and address, and the columns it was parked in go.
--
-- One transaction: half of this applied would be a site with two ideas of what a project is.
BEGIN;

-- Status: in progress or archived. A project nobody decided on is an old one, so it's archived,
-- and restoring it is one press.
CREATE TYPE "ProjectStatus_new" AS ENUM ('IN_PROGRESS', 'ARCHIVED');
ALTER TABLE "projects" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "projects" ALTER COLUMN "status" TYPE "ProjectStatus_new"
USING (CASE WHEN "archived" IS FALSE THEN 'IN_PROGRESS' ELSE 'ARCHIVED' END::"ProjectStatus_new");
DROP TYPE "ProjectStatus";
ALTER TYPE "ProjectStatus_new" RENAME TO "ProjectStatus";
ALTER TABLE "projects" ALTER COLUMN "status" SET DEFAULT 'IN_PROGRESS';

-- CreateTable
CREATE TABLE "project_addresses" (
    "slug" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_addresses_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "project_rejoins" (
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "discord_role_id" TEXT,

    CONSTRAINT "project_rejoins_pkey" PRIMARY KEY ("project_id","user_id")
);

-- Names, then addresses.
UPDATE "projects" SET "title" = "new_title" WHERE "new_title" IS NOT NULL;

-- A project that picked the address of a row merged into it swaps with that row, since only one
-- of them can hold it. Its old address still finds the project, through the row.
CREATE TEMPORARY TABLE "swaps" ON COMMIT DROP AS
SELECT p."id" AS "project_id", p."slug" AS "old_slug", p."new_slug", r."id" AS "row_id"
FROM "projects" p
JOIN "projects" r ON r."merged_into_id" = p."id" AND r."slug" = p."new_slug";

UPDATE "projects" SET "slug" = 'moving-' || "id" WHERE "id" IN (SELECT "row_id" FROM "swaps");

INSERT INTO "project_addresses" ("slug", "project_id")
SELECT "slug", "id" FROM "projects"
WHERE "new_slug" IS NOT NULL AND "id" NOT IN (SELECT "project_id" FROM "swaps");

UPDATE "projects" SET "slug" = "new_slug" WHERE "new_slug" IS NOT NULL;

UPDATE "projects" SET "slug" = s."old_slug" FROM "swaps" s WHERE "projects"."id" = s."row_id";

-- Everybody on an older semester of a project keeps its Discord role for two weeks, and is asked
-- whether they're back. The two weeks start today, or with spring if it hasn't begun. The role is
-- the one on the newest row they were on.
INSERT INTO "project_rejoins" ("project_id", "user_id", "until", "discord_role_id")
SELECT DISTINCT ON (r."merged_into_id", m."user_id")
    r."merged_into_id",
    m."user_id",
    GREATEST(CURRENT_TIMESTAMP, TIMESTAMPTZ '2027-01-11 00:00:00+00') + INTERVAL '14 days',
    r."discord_role_id"
FROM "project_members" m
JOIN "projects" r ON r."id" = m."project_id"
WHERE r."merged_into_id" IS NOT NULL
ORDER BY r."merged_into_id", m."user_id", r."term_year" DESC, r."term_season" DESC;

-- A Google Calendar on an older row would go on publishing with nobody able to manage it.
UPDATE "google_calendars" SET "project_id" = p."merged_into_id"
FROM "projects" p WHERE p."id" = "google_calendars"."project_id" AND p."merged_into_id" IS NOT NULL;
UPDATE "events" SET "project_id" = p."merged_into_id"
FROM "projects" p
WHERE p."id" = "events"."project_id" AND p."merged_into_id" IS NOT NULL AND "events"."google_id" IS NOT NULL;

-- DropIndex
DROP INDEX "projects_featured_idx";

-- DropIndex
DROP INDEX "projects_featured_started_at_idx";

-- DropIndex
DROP INDEX "projects_new_slug_key";

-- AlterTable
ALTER TABLE "project_semester_people" ADD COLUMN     "listed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "team_name" TEXT;

-- Until now a project had one semester of its own, so any other was added by an officer.
ALTER TABLE "project_semesters" ADD COLUMN     "added" BOOLEAN NOT NULL DEFAULT false;
UPDATE "project_semesters" SET "added" = true
FROM "projects" p
WHERE p."id" = "project_semesters"."project_id"
  AND (p."term_year", p."term_season") IS DISTINCT FROM ("project_semesters"."term_year", "project_semesters"."term_season");

-- AlterTable
ALTER TABLE "projects" DROP COLUMN "archived",
DROP COLUMN "featured",
DROP COLUMN "new_slug",
DROP COLUMN "new_title",
DROP COLUMN "season",
ADD COLUMN     "meetings_carried" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "project_rejoins_user_id_idx" ON "project_rejoins"("user_id");

-- CreateIndex
CREATE INDEX "project_rejoins_until_idx" ON "project_rejoins"("until");

-- AddForeignKey
ALTER TABLE "project_addresses" ADD CONSTRAINT "project_addresses_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_rejoins" ADD CONSTRAINT "project_rejoins_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_rejoins" ADD CONSTRAINT "project_rejoins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
