-- CreateEnum
CREATE TYPE "DocumentTopic" AS ENUM ('leave_attendance', 'expense_travel', 'loan', 'exit', 'assets', 'performance', 'promotion_increment', 'hiring_eligibility', 'internship', 'code_of_conduct', 'cybersecurity', 'email_communication', 'dress_code', 'anti_harassment', 'other');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "topic" "DocumentTopic";
