-- AlterEnum
ALTER TYPE "ApprovalStatus" ADD VALUE 'FAILED';

-- AlterTable
ALTER TABLE "Approval" ADD COLUMN     "executedTxId" TEXT,
ADD COLUMN     "result" TEXT,
ADD COLUMN     "scheduleTxId" TEXT;
