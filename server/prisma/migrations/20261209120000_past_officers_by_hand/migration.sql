-- Past officers become a list kept by hand. The board keeps only today's seats, and leaving it
-- no longer writes history.

-- CreateTable
CREATE TABLE "past_officers" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "user_id" TEXT,
    "photo_url" TEXT,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "past_officers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "past_officers_term_sort_order_idx" ON "past_officers"("term", "sort_order");

-- CreateIndex
CREATE INDEX "past_officers_user_id_idx" ON "past_officers"("user_id");

-- AddForeignKey
ALTER TABLE "past_officers" ADD CONSTRAINT "past_officers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Copy the old archive: every closed or seatless term, under the academic-year heading the old
-- page drew (August is the cut-over), in board order inside each year.
INSERT INTO "past_officers" ("id", "term", "position", "full_name", "user_id", "photo_url", "sort_order", "updated_at")
SELECT
    old."id",
    old."term",
    old."position",
    old."full_name",
    old."user_id",
    old."photo_url",
    (row_number() OVER (
        PARTITION BY old."term"
        ORDER BY old."seat_order", old."position", old."started_at", old."full_name"
    ) - 1)::int,
    CURRENT_TIMESTAMP
FROM (
    SELECT
        t."id",
        t."full_name",
        t."user_id",
        t."photo_url",
        t."started_at",
        CASE
            WHEN t."position" IS NULL THEN 'Officer'
            WHEN t."position" LIKE 'custom:%' THEN substr(t."position", 8)
            ELSE initcap(replace(t."position", '_', ' '))
        END AS "position",
        COALESCE(s."display_order", 1000) AS "seat_order",
        (EXTRACT(YEAR FROM t."started_at")::int
            - CASE WHEN EXTRACT(MONTH FROM t."started_at") >= 8 THEN 0 ELSE 1 END)::text
        || '–' ||
        (EXTRACT(YEAR FROM COALESCE(t."ended_at", t."started_at"))::int
            - CASE WHEN EXTRACT(MONTH FROM COALESCE(t."ended_at", t."started_at")) >= 8 THEN 0 ELSE 1 END
            + 1)::text AS "term"
    FROM "officer_terms" t
    LEFT JOIN "officer_seats" s ON s."position" = t."position"
    WHERE t."ended_at" IS NOT NULL OR t."position" IS NULL
) old;

DELETE FROM "officer_terms" WHERE "ended_at" IS NOT NULL OR "position" IS NULL;

-- DropIndex
DROP INDEX "officer_terms_ended_at_position_idx";

-- DropIndex
DROP INDEX "officer_terms_started_at_idx";

-- AlterTable
ALTER TABLE "officer_terms" DROP COLUMN "ended_at",
DROP COLUMN "ended_reason",
ALTER COLUMN "position" SET NOT NULL;

-- CreateIndex
CREATE INDEX "officer_terms_position_idx" ON "officer_terms"("position");

-- The Discord Officer Alumni sync is gone. ALUMNI on /members is anybody linked to a past officer.
-- DropIndex
DROP INDEX "users_officer_alumnus_idx";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "officer_alumnus";
