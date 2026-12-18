import { PrismaClient, Prisma } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/**
 * Executes queries inside a transaction with PostgreSQL RLS session variables bound
 * so defense-in-depth row-level tenant policies cannot be bypassed.
 */
export async function runInTenantTransaction<T>(
  companyId: string | null,
  isSuperAdmin: boolean,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  client?: PrismaClient
): Promise<T> {
  const db = client ?? prisma;
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.is_super_admin', ${isSuperAdmin ? "true" : "false"}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId ?? ""}, true)`;
    return fn(tx);
  });
}
