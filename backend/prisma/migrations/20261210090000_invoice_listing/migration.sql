CREATE FUNCTION invoice_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT lower(translate(regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'), 'Đđ', 'Dd'));
$$;

CREATE INDEX "Contract_roomId_idx" ON "Contract"("roomId");
CREATE INDEX "Invoice_period_contractId_idx" ON "Invoice"("period", "contractId");
CREATE INDEX "Payment_invoiceId_paidAt_id_idx" ON "Payment"("invoiceId", "paidAt", "id");

CREATE TABLE "InvoiceIssueRun" (
  "id" UUID NOT NULL,
  "buildingId" INTEGER NOT NULL,
  "period" TEXT NOT NULL,
  "throughId" INTEGER NOT NULL,
  "afterId" INTEGER NOT NULL DEFAULT 0,
  "total" INTEGER NOT NULL,
  "issued" INTEGER NOT NULL DEFAULT 0,
  "done" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InvoiceIssueRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InvoiceIssueRun_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "InvoiceIssueRun_buildingId_idx" ON "InvoiceIssueRun"("buildingId");
