import {
  and,
  desc,
  eq,
  gte,
  inArray,
  lt,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import {
  inventoryDevices,
  payments,
  returns as salesReturns,
  saleItems,
  sales,
} from "../drizzle/schema";
import type { getDb } from "./db";
import { type DashboardDateRange, dashboardDateKeys } from "./pos.helpers";

type DashboardDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type PaymentMethod = (typeof payments.$inferSelect)["method"];
type RecentSale = Pick<
  typeof sales.$inferSelect,
  "id" | "transactionId" | "branchId" | "totalHalala" | "status" | "soldAt"
>;

export type DashboardPaymentSummary = {
  method: PaymentMethod;
  completedHalala: number;
  pendingHalala: number;
};

export type DashboardDailyTotal = {
  date: string;
  totalHalala: number;
};

export type DashboardSummary = {
  branchId: number;
  range: {
    /** Inclusive Saudi calendar boundary, serialized as an ISO instant. */
    start: string;
    /** Exclusive Saudi calendar boundary, serialized as an ISO instant. */
    end: string;
    timezone: "Asia/Riyadh";
  };
  availableDevices: number;
  inventoryCostHalala: number;
  recentSales: RecentSale[];
  /** Gross sold-item value before any trade-in credit. */
  salesTotalHalala: number;
  /** Invoice cash due after trade-in credit, not a payment settlement total. */
  cashDueHalala: number;
  /** Trade-in credit derived from gross sold items less invoice cash due. */
  tradeInCreditHalala: number;
  netSalesHalala: number;
  returnTotalHalala: number;
  paymentSummary: DashboardPaymentSummary[];
  dailyTotals: DashboardDailyTotal[];
  lastUpdatedAt: string;
};

const reportableSaleStatuses = [
  "completed",
  "pending_sync",
  "returned",
] as const;
const numericSum = (column: SQLWrapper) =>
  sql<number>`coalesce(sum(${column}), 0)`.mapWith(Number);
const saudiDate = (column: SQLWrapper) =>
  sql<string>`date_format(convert_tz(${column}, '+00:00', '+03:00'), '%Y-%m-%d')`;

/**
 * Reads one branch's bounded dashboard report. Customer tables are intentionally
 * not joined, so this response contains no customer identity data.
 */
export async function getDashboardSummary(
  db: DashboardDatabase,
  branchId: number,
  range: DashboardDateRange
): Promise<DashboardSummary> {
  const saleFilters = and(
    eq(sales.branchId, branchId),
    inArray(sales.status, reportableSaleStatuses),
    gte(sales.soldAt, range.start),
    lt(sales.soldAt, range.end)
  );
  const returnFilters = and(
    eq(salesReturns.branchId, branchId),
    gte(salesReturns.createdAt, range.start),
    lt(salesReturns.createdAt, range.end)
  );
  const salesDate = saudiDate(sales.soldAt);
  const returnsDate = saudiDate(salesReturns.createdAt);

  const [
    stockRows,
    salesRows,
    cashDueRows,
    returnRows,
    paymentRows,
    salesByDay,
    returnsByDay,
    recentSales,
  ] = await Promise.all([
    db
      .select({
        availableDevices: sql<number>`count(*)`.mapWith(Number),
        inventoryCostHalala: numericSum(inventoryDevices.costHalala),
      })
      .from(inventoryDevices)
      .where(
        and(
          eq(inventoryDevices.branchId, branchId),
          eq(inventoryDevices.status, "available")
        )
      ),
    db
      .select({ salesTotalHalala: numericSum(saleItems.unitPriceHalala) })
      .from(saleItems)
      .innerJoin(sales, eq(saleItems.saleId, sales.id))
      .where(saleFilters),
    db
      .select({ cashDueHalala: numericSum(sales.totalHalala) })
      .from(sales)
      .where(saleFilters),
    db
      .select({ returnTotalHalala: numericSum(saleItems.unitPriceHalala) })
      .from(salesReturns)
      .innerJoin(saleItems, eq(salesReturns.saleItemId, saleItems.id))
      .where(returnFilters),
    db
      .select({
        method: payments.method,
        completedHalala:
          sql<number>`coalesce(sum(case when ${payments.status} = 'completed' then ${payments.amountHalala} else 0 end), 0)`.mapWith(
            Number
          ),
        pendingHalala:
          sql<number>`coalesce(sum(case when ${payments.status} = 'pending' then ${payments.amountHalala} else 0 end), 0)`.mapWith(
            Number
          ),
      })
      .from(payments)
      .innerJoin(sales, eq(payments.saleId, sales.id))
      .where(saleFilters)
      .groupBy(payments.method),
    db
      .select({
        date: salesDate.as("date"),
        totalHalala: numericSum(saleItems.unitPriceHalala),
      })
      .from(saleItems)
      .innerJoin(sales, eq(saleItems.saleId, sales.id))
      .where(saleFilters)
      .groupBy(salesDate),
    db
      .select({
        date: returnsDate.as("date"),
        totalHalala: numericSum(saleItems.unitPriceHalala),
      })
      .from(salesReturns)
      .innerJoin(saleItems, eq(salesReturns.saleItemId, saleItems.id))
      .where(returnFilters)
      .groupBy(returnsDate),
    db
      .select({
        id: sales.id,
        transactionId: sales.transactionId,
        branchId: sales.branchId,
        totalHalala: sales.totalHalala,
        status: sales.status,
        soldAt: sales.soldAt,
      })
      .from(sales)
      .where(eq(sales.branchId, branchId))
      .orderBy(desc(sales.soldAt))
      .limit(20),
  ]);

  const salesTotalHalala = Number(salesRows[0]?.salesTotalHalala ?? 0);
  const cashDueHalala = Number(cashDueRows[0]?.cashDueHalala ?? 0);
  const returnTotalHalala = Number(returnRows[0]?.returnTotalHalala ?? 0);
  const grossByDay = new Map<string, number>(
    salesByDay.map(row => [row.date, Number(row.totalHalala ?? 0)])
  );
  const returnsByDate = new Map<string, number>(
    returnsByDay.map(row => [row.date, Number(row.totalHalala ?? 0)])
  );
  const paymentSummary: DashboardPaymentSummary[] = paymentRows.map(row => ({
    method: row.method,
    completedHalala: Number(row.completedHalala ?? 0),
    pendingHalala: Number(row.pendingHalala ?? 0),
  }));
  const dailyTotals: DashboardDailyTotal[] = dashboardDateKeys(range).map(
    date => ({
      date,
      totalHalala: (grossByDay.get(date) ?? 0) - (returnsByDate.get(date) ?? 0),
    })
  );

  return {
    branchId,
    range: {
      start: range.start.toISOString(),
      end: range.end.toISOString(),
      timezone: "Asia/Riyadh",
    },
    availableDevices: Number(stockRows[0]?.availableDevices ?? 0),
    inventoryCostHalala: Number(stockRows[0]?.inventoryCostHalala ?? 0),
    recentSales,
    salesTotalHalala,
    cashDueHalala,
    tradeInCreditHalala: salesTotalHalala - cashDueHalala,
    netSalesHalala: salesTotalHalala - returnTotalHalala,
    returnTotalHalala,
    paymentSummary,
    dailyTotals,
    lastUpdatedAt: new Date().toISOString(),
  };
}
