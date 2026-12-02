-- CreateEnum
CREATE TYPE "EmployeeDocumentCategory" AS ENUM ('CV', 'CNIC_COPY', 'DEGREE_CERTIFICATE', 'EXPERIENCE_LETTER', 'OTHER');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "photoMimeType" TEXT,
ADD COLUMN     "photoPath" TEXT;

-- AlterTable
ALTER TABLE "EmployeeQualification" ADD COLUMN     "grade" TEXT,
ADD COLUMN     "subject" TEXT;

-- CreateTable
CREATE TABLE "EmployeeDocument" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "category" "EmployeeDocumentCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" INTEGER,
    "uploadedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
