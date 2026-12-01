BEGIN;
CREATE TABLE "CheckoutRecord" (
  "idempotencyKey" TEXT NOT NULL PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "cartId" TEXT NOT NULL,
  "actorUserId" TEXT,
  "sessionHash" TEXT NOT NULL,
  "merchandiseGross" DECIMAL(10,2) NOT NULL,
  "shippingStatus" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("shippingStatus" IN ('PENDING','CONFIRMED')),
  "shippingCost" DECIMAL(10,2) CHECK ("shippingCost" >= 0),
  "snapshot" JSONB NOT NULL,
  "billingStatus" TEXT NOT NULL DEFAULT 'NOT_REQUESTED' CHECK ("billingStatus" IN ('NOT_REQUESTED','PENDING','INVOICED')),
  "invoicedAt" TIMESTAMP(3), "invoicedBy" TEXT, "invoiceReference" TEXT,
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CheckoutRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CheckoutRecord_orderId_key" ON "CheckoutRecord"("orderId");
CREATE INDEX "CheckoutRecord_cartId_idx" ON "CheckoutRecord"("cartId");
CREATE TABLE "CustomerFiscalProfile" (
  "customerId" TEXT NOT NULL PRIMARY KEY,
  "data" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerFiscalProfile_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
COMMIT;
