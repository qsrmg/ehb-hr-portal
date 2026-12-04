-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequestType" ADD VALUE 'INCREMENT';
ALTER TYPE "RequestType" ADD VALUE 'PROMOTION';

-- CreateTable
CREATE TABLE "CareerDecision" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "kind" "RequestType" NOT NULL,
    "incrementAmount" DECIMAL(12,2),
    "basicSalaryBefore" DECIMAL(12,2),
    "designationBefore" TEXT,
    "newDesignation" TEXT,
    "gradeBefore" TEXT,
    "newGrade" TEXT,
    "effectiveDate" DATE NOT NULL,
    "requestId" INTEGER NOT NULL,
    "decidedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CareerDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CareerDecision_requestId_key" ON "CareerDecision"("requestId");

-- CreateIndex
CREATE INDEX "CareerDecision_employeeId_idx" ON "CareerDecision"("employeeId");

-- AddForeignKey
ALTER TABLE "CareerDecision" ADD CONSTRAINT "CareerDecision_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareerDecision" ADD CONSTRAINT "CareerDecision_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CareerDecision" ADD CONSTRAINT "CareerDecision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
