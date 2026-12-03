-- CreateEnum
CREATE TYPE "ProposalAction" AS ENUM ('TRANSFER', 'VAULT_DEPOSIT');

-- CreateEnum
CREATE TYPE "Asset" AS ENUM ('HBAR', 'USDC');

-- CreateEnum
CREATE TYPE "VerdictOutcome" AS ENUM ('ALLOW', 'ESCALATE', 'REJECT');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'SIGNED', 'EXPIRED');

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL,
    "a2aTaskId" TEXT,
    "action" "ProposalAction" NOT NULL,
    "amount" DECIMAL(38,8) NOT NULL,
    "asset" "Asset" NOT NULL,
    "target" TEXT NOT NULL,
    "targetEns" TEXT,
    "reasoning" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verdict" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "outcome" "VerdictOutcome" NOT NULL,
    "rulesFired" JSONB NOT NULL,
    "hcsSequenceNumber" BIGINT,
    "txId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Verdict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Approval" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "scheduleId" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "signedBy" TEXT,
    "signedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpendCounter" (
    "accountId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "asset" "Asset" NOT NULL,
    "totalSpent" DECIMAL(38,8) NOT NULL DEFAULT 0,

    CONSTRAINT "SpendCounter_pkey" PRIMARY KEY ("accountId","day","asset")
);

-- CreateIndex
CREATE UNIQUE INDEX "Proposal_a2aTaskId_key" ON "Proposal"("a2aTaskId");

-- CreateIndex
CREATE INDEX "Proposal_target_idx" ON "Proposal"("target");

-- CreateIndex
CREATE INDEX "Proposal_createdAt_idx" ON "Proposal"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Verdict_proposalId_key" ON "Verdict"("proposalId");

-- CreateIndex
CREATE INDEX "Verdict_outcome_idx" ON "Verdict"("outcome");

-- CreateIndex
CREATE UNIQUE INDEX "Approval_proposalId_key" ON "Approval"("proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "Approval_scheduleId_key" ON "Approval"("scheduleId");

-- CreateIndex
CREATE INDEX "Approval_status_idx" ON "Approval"("status");

-- AddForeignKey
ALTER TABLE "Verdict" ADD CONSTRAINT "Verdict_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
