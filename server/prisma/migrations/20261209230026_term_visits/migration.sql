-- Who used the site signed in, by semester, for the statistics desk. Nothing before this is known.

-- CreateTable
CREATE TABLE "term_visits" (
    "user_id" TEXT NOT NULL,
    "term_year" INTEGER NOT NULL,
    "term_season" "Season" NOT NULL,
    "first_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "term_visits_pkey" PRIMARY KEY ("user_id","term_year","term_season")
);

-- CreateIndex
CREATE INDEX "term_visits_term_year_term_season_idx" ON "term_visits"("term_year", "term_season");

-- AddForeignKey
ALTER TABLE "term_visits" ADD CONSTRAINT "term_visits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
