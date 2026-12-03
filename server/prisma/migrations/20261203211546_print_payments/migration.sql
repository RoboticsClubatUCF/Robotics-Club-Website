-- CreateEnum
CREATE TYPE "PrintPaymentStatus" AS ENUM ('DUE', 'PAID', 'CANCELED', 'REFUNDED');

-- CreateTable
CREATE TABLE "print_payments" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "request_id" TEXT,
    "grams" DECIMAL(8,2) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "refunded_cents" INTEGER NOT NULL DEFAULT 0,
    "status" "PrintPaymentStatus" NOT NULL DEFAULT 'DUE',
    "owed_after_print" BOOLEAN NOT NULL DEFAULT false,
    "stripe_payment_intent_id" TEXT,
    "receipt_url" TEXT,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "print_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "print_payments_stripe_payment_intent_id_key" ON "print_payments"("stripe_payment_intent_id");

-- CreateIndex
CREATE INDEX "print_payments_user_id_status_idx" ON "print_payments"("user_id", "status");

-- CreateIndex
CREATE INDEX "print_payments_request_id_idx" ON "print_payments"("request_id");

-- AddForeignKey
ALTER TABLE "print_payments" ADD CONSTRAINT "print_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "print_payments" ADD CONSTRAINT "print_payments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "print_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
