-- AlterEnum
ALTER TYPE "RequestType" ADD VALUE 'LOAN';

-- AlterEnum
ALTER TYPE "SettlementItemKind" ADD VALUE 'LOAN_OUTSTANDING';

-- CreateTable
CREATE TABLE "LoanRequest" (
    "id" SERIAL NOT NULL,
    "requestId" INTEGER NOT NULL,
    "amountRequested" DECIMAL(12,2) NOT NULL,
    "monthsRequested" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "monthlySalaryAtRequest" DECIMAL(12,2),
    "salaryBasis" DECIMAL(12,2),
    "amountApproved" DECIMAL(12,2),
    "monthsApproved" INTEGER,
    "facilityWithdrawnAt" TIMESTAMP(3),
    "facilityWithdrawnById" INTEGER,
    "facilityWithdrawnNote" TEXT,
    "settledEarlyAt" TIMESTAMP(3),
    "settledEarlyById" INTEGER,
    "settledEarlyAmount" DECIMAL(12,2),

    CONSTRAINT "LoanRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanInstalment" (
    "id" SERIAL NOT NULL,
    "loanId" INTEGER NOT NULL,
    "order" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "recoveredAt" TIMESTAMP(3),
    "recoveredById" INTEGER,

    CONSTRAINT "LoanInstalment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoanRequest_requestId_key" ON "LoanRequest"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "LoanInstalment_loanId_order_key" ON "LoanInstalment"("loanId", "order");

-- AddForeignKey
ALTER TABLE "LoanRequest" ADD CONSTRAINT "LoanRequest_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanRequest" ADD CONSTRAINT "LoanRequest_facilityWithdrawnById_fkey" FOREIGN KEY ("facilityWithdrawnById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanRequest" ADD CONSTRAINT "LoanRequest_settledEarlyById_fkey" FOREIGN KEY ("settledEarlyById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanInstalment" ADD CONSTRAINT "LoanInstalment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "LoanRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanInstalment" ADD CONSTRAINT "LoanInstalment_recoveredById_fkey" FOREIGN KEY ("recoveredById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
