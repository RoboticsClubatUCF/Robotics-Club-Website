-- CreateEnum
CREATE TYPE "PrintCreditKind" AS ENUM ('TOP_UP', 'CHARGE');

-- CreateEnum
CREATE TYPE "PrintCreditStatus" AS ENUM ('PENDING', 'SETTLED', 'CANCELED');

-- CreateTable
CREATE TABLE "print_credit" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "PrintCreditKind" NOT NULL,
    "status" "PrintCreditStatus" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "refunded_cents" INTEGER NOT NULL DEFAULT 0,
    "request_id" TEXT,
    "grams" DECIMAL(8,2),
    "label" TEXT,
    "stripe_payment_intent_id" TEXT,
    "receipt_url" TEXT,
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "print_credit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "print_credit_request_id_key" ON "print_credit"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "print_credit_stripe_payment_intent_id_key" ON "print_credit"("stripe_payment_intent_id");

-- CreateIndex
CREATE INDEX "print_credit_user_id_status_idx" ON "print_credit"("user_id", "status");

-- AddForeignKey
ALTER TABLE "print_credit" ADD CONSTRAINT "print_credit_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "print_credit" ADD CONSTRAINT "print_credit_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "print_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
