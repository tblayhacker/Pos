import { eq } from "drizzle-orm";
import { accountCredentials, users } from "../drizzle/schema";
import { getDb } from "../server/db";
import { getReport } from "../server/reporting/service";

async function main() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [owner] = await db
    .select({
      id: users.id,
      role: users.role,
      accountRole: accountCredentials.accountRole,
    })
    .from(users)
    .innerJoin(accountCredentials, eq(accountCredentials.userId, users.id))
    .where(eq(accountCredentials.accountRole, "owner"))
    .limit(1);
  if (!owner)
    throw new Error("Configured owner not found; no report requested");
  const day =
    process.argv.find(arg => arg.startsWith("--date="))?.slice(7) ??
    new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const report = await getReport(db, owner, { from: day, to: day });
  console.log(
    JSON.stringify({
      readOnly: true,
      date: day,
      complete: report.meta.complete,
      branches: report.branches.length,
      salesCount: report.sales.length,
      purchaseCount: report.purchases.length,
      currentOpenMovements: report.movements.currentOpenTotal,
      cash: report.cash.branches.map(row => ({
        branchId: row.branchId,
        status: row.status,
        openingHalala: row.openingHalala,
      })),
    })
  );
}
main()
  .then(() => process.exit(0))
  .catch(error => {
    const diagnostic: {
      name?: string;
      code?: string;
      errno?: number;
      sqlState?: string;
      sqlMessage?: string;
    }[] = [];
    let cause = error;
    for (let depth = 0; depth < 5 && cause; depth++, cause = cause.cause) {
      diagnostic.push({
        name: cause.name,
        code: cause.code,
        errno: cause.errno,
        sqlState: cause.sqlState,
        sqlMessage: cause.sqlMessage,
      });
    }
    console.error(JSON.stringify({ readOnly: true, failed: true, diagnostic }));
    process.exit(1);
  });
