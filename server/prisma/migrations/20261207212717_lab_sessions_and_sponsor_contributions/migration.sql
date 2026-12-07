-- CreateEnum
CREATE TYPE "LabCloseReason" AS ENUM ('OFFICER', 'CURFEW', 'DISCORD');

-- CreateTable
CREATE TABLE "sponsor_contributions" (
    "id" TEXT NOT NULL,
    "sponsor_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "in_kind" BOOLEAN NOT NULL DEFAULT false,
    "received_on" DATE NOT NULL,
    "note" TEXT,
    "recorded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sponsor_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_sessions" (
    "id" TEXT NOT NULL,
    "opened_at" TIMESTAMP(3) NOT NULL,
    "opened_by_id" TEXT,
    "closed_at" TIMESTAMP(3),
    "closed_by_id" TEXT,
    "close_reason" "LabCloseReason",

    CONSTRAINT "lab_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sponsor_contributions_received_on_idx" ON "sponsor_contributions"("received_on");

-- CreateIndex
CREATE INDEX "sponsor_contributions_sponsor_id_idx" ON "sponsor_contributions"("sponsor_id");

-- CreateIndex
CREATE INDEX "lab_sessions_opened_at_idx" ON "lab_sessions"("opened_at");

-- CreateIndex
CREATE INDEX "lab_sessions_closed_at_idx" ON "lab_sessions"("closed_at");

-- AddForeignKey
ALTER TABLE "sponsor_contributions" ADD CONSTRAINT "sponsor_contributions_sponsor_id_fkey" FOREIGN KEY ("sponsor_id") REFERENCES "sponsors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sponsor_contributions" ADD CONSTRAINT "sponsor_contributions_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sessions" ADD CONSTRAINT "lab_sessions_opened_by_id_fkey" FOREIGN KEY ("opened_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_sessions" ADD CONSTRAINT "lab_sessions_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A lab open at deploy gets its running session, so tonight's close has a row to end.
INSERT INTO "lab_sessions" ("id", "opened_at", "opened_by_id")
SELECT gen_random_uuid(), "changed_at", "changed_by_id"
FROM "lab_status"
WHERE "id" = 'current' AND "open" = true;
