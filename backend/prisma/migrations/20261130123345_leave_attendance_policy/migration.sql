-- CreateEnum
CREATE TYPE "MaternityReason" AS ENUM ('MISCARRIAGE', 'STILLBIRTH', 'COMPLICATION');

-- AlterEnum
ALTER TYPE "RequestType" ADD VALUE 'OVERTIME';

-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "childBirthDate" DATE,
ADD COLUMN     "expectedDeliveryDate" DATE,
ADD COLUMN     "maternityReason" "MaternityReason";

-- AlterTable
ALTER TABLE "LeaveType" ADD COLUMN     "contractQuota" DECIMAL(5,1),
ADD COLUMN     "maxPerRequest" DECIMAL(5,1);

-- CreateTable
CREATE TABLE "OvertimeRequest" (
    "id" SERIAL NOT NULL,
    "requestId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startMinutes" INTEGER NOT NULL,
    "endMinutes" INTEGER NOT NULL,
    "rawHours" DECIMAL(5,2) NOT NULL,
    "weightedHours" DECIMAL(5,2) NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OvertimeRequest_requestId_key" ON "OvertimeRequest"("requestId");

-- AddForeignKey
ALTER TABLE "OvertimeRequest" ADD CONSTRAINT "OvertimeRequest_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
