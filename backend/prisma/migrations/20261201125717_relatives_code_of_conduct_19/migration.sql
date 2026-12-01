-- CreateEnum
CREATE TYPE "RelativeRelationship" AS ENUM ('PARENT', 'GRANDPARENT', 'IN_LAW', 'SPOUSE_OR_PARTNER', 'COUSIN', 'CHILD', 'GRANDCHILD', 'SIBLING', 'UNCLE_OR_AUNT', 'NIECE_OR_NEPHEW', 'STEPPARENT', 'STEPCHILD', 'ADOPTED_CHILD', 'OTHER');

-- CreateEnum
CREATE TYPE "RelativeConflictKind" AS ENUM ('REPORTING_LINE', 'SAME_DEPARTMENT');

-- CreateEnum
CREATE TYPE "RelativeConflictStatus" AS ENUM ('OPEN', 'RESOLVED_TRANSFER', 'ACCEPTED_EXCEPTION');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "relativesConfirmedNoneAt" TIMESTAMP(3),
ADD COLUMN     "relativesDeclarationCollectedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "JobApplication" ADD COLUMN     "referredById" INTEGER;

-- CreateTable
CREATE TABLE "RelativeDeclaration" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "relativeName" TEXT NOT NULL,
    "relativeEmployeeId" INTEGER,
    "relationship" "RelativeRelationship" NOT NULL,
    "relationshipOther" TEXT,
    "isApplicant" BOOLEAN NOT NULL DEFAULT false,
    "department" TEXT,
    "notes" TEXT,
    "declaredById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RelativeDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RelativeConflict" (
    "id" SERIAL NOT NULL,
    "declarationId" INTEGER NOT NULL,
    "employeeAId" INTEGER NOT NULL,
    "employeeBId" INTEGER NOT NULL,
    "kind" "RelativeConflictKind" NOT NULL,
    "status" "RelativeConflictStatus" NOT NULL DEFAULT 'OPEN',
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hodConfirmedById" INTEGER,
    "hodConfirmedAt" TIMESTAMP(3),
    "hrConfirmedById" INTEGER,
    "hrConfirmedAt" TIMESTAMP(3),
    "transferredEmployeeId" INTEGER,
    "exceptionReason" TEXT,
    "discriminationFreeStatement" TEXT,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "RelativeConflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RelativeDeclaration_employeeId_idx" ON "RelativeDeclaration"("employeeId");

-- CreateIndex
CREATE INDEX "RelativeDeclaration_relativeEmployeeId_idx" ON "RelativeDeclaration"("relativeEmployeeId");

-- CreateIndex
CREATE INDEX "RelativeConflict_employeeAId_idx" ON "RelativeConflict"("employeeAId");

-- CreateIndex
CREATE INDEX "RelativeConflict_employeeBId_idx" ON "RelativeConflict"("employeeBId");

-- AddForeignKey
ALTER TABLE "RelativeDeclaration" ADD CONSTRAINT "RelativeDeclaration_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeDeclaration" ADD CONSTRAINT "RelativeDeclaration_relativeEmployeeId_fkey" FOREIGN KEY ("relativeEmployeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeDeclaration" ADD CONSTRAINT "RelativeDeclaration_declaredById_fkey" FOREIGN KEY ("declaredById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_declarationId_fkey" FOREIGN KEY ("declarationId") REFERENCES "RelativeDeclaration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_employeeAId_fkey" FOREIGN KEY ("employeeAId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_employeeBId_fkey" FOREIGN KEY ("employeeBId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_hodConfirmedById_fkey" FOREIGN KEY ("hodConfirmedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_hrConfirmedById_fkey" FOREIGN KEY ("hrConfirmedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelativeConflict" ADD CONSTRAINT "RelativeConflict_transferredEmployeeId_fkey" FOREIGN KEY ("transferredEmployeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
