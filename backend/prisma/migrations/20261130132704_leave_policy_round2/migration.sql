-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "isEmergency" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "noDocumentAdjusted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LeaveType" ADD COLUMN     "phased" BOOLEAN NOT NULL DEFAULT false;
