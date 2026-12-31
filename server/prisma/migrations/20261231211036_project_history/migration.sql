-- One project per build, with its semesters kept: the tables behind the officers' ORGANIZE page.
-- Adds only. The public site reads none of it yet.

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "archived" BOOLEAN,
ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "merged_into_id" TEXT,
ADD COLUMN     "new_slug" TEXT,
ADD COLUMN     "new_title" TEXT,
ADD COLUMN     "pinned" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "project_semesters" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "term_year" INTEGER NOT NULL,
    "term_season" "Season" NOT NULL,
    "update" TEXT,
    "results" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_semesters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_semester_people" (
    "id" TEXT NOT NULL,
    "semester_id" TEXT NOT NULL,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "rank" "ProjectMemberRank" NOT NULL DEFAULT 'MEMBER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_semester_people_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_semesters_project_id_term_year_term_season_key" ON "project_semesters"("project_id", "term_year", "term_season");

-- CreateIndex
CREATE INDEX "project_semester_people_user_id_idx" ON "project_semester_people"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_semester_people_semester_id_user_id_key" ON "project_semester_people"("semester_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_new_slug_key" ON "projects"("new_slug");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_semesters" ADD CONSTRAINT "project_semesters_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_semester_people" ADD CONSTRAINT "project_semester_people_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "project_semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_semester_people" ADD CONSTRAINT "project_semester_people_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every project starts with the semester it was filed under.
INSERT INTO "project_semesters" ("id", "project_id", "term_year", "term_season", "updated_at")
SELECT gen_random_uuid(), "id", "term_year", "term_season", CURRENT_TIMESTAMP
FROM "projects";

-- A finished project is archived, and one from Fall 2026 on is running. An older one still marked
-- in progress stays null, for an officer to decide.
UPDATE "projects"
SET "archived" = CASE
    WHEN "status" IN ('COMPLETED', 'ARCHIVED') THEN true
    WHEN ("term_year", "term_season") >= (2026, 'FALL'::"Season") THEN false
END;
