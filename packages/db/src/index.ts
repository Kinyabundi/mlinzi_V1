import { PrismaClient } from "@prisma/client";

export { Prisma, PrismaClient } from "@prisma/client";
export type { Approval, Proposal as ProposalRecord, SpendCounter, Verdict } from "@prisma/client";

/** Create a Prisma client for the given connection URL (from validated config). */
export function createDbClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: databaseUrl } } });
}
