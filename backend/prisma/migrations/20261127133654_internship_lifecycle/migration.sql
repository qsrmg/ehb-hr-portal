-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequestType" ADD VALUE 'INTERNSHIP_EXTENSION';
ALTER TYPE "RequestType" ADD VALUE 'INTERNSHIP_CONVERSION';

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "employmentType" "EmploymentType" NOT NULL DEFAULT 'PERMANENT',
ADD COLUMN     "internshipEndDate" DATE;

-- CreateTable
CREATE TABLE "InternshipDecision" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "previousInternshipEndDate" DATE,
    "newInternshipEndDate" DATE,
    "reason" TEXT,
    "requestId" INTEGER NOT NULL,
    "decidedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InternshipDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InternshipDecision_requestId_key" ON "InternshipDecision"("requestId");

-- AddForeignKey
ALTER TABLE "InternshipDecision" ADD CONSTRAINT "InternshipDecision_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternshipDecision" ADD CONSTRAINT "InternshipDecision_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternshipDecision" ADD CONSTRAINT "InternshipDecision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
