import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import {
  branches,
  inventoryDevices,
  payments,
  purchases,
  returns as salesReturns,
  saleItems,
  sales,
  users,
} from "../../drizzle/schema";
import type {
  ReportBranch,
  ReportDevice,
  ReportInventorySnapshot,
  ReportPayment,
  ReportPurchase,
  ReportRange,
  ReportReturn,
  ReportSale,
} from "../../shared/reporting";
import type { ReportingDatabase } from "./access";
import { isTradeInPurchase, purchasePaymentLabel } from "./calculations";
import { REPORT_ROW_LIMIT, saudiDateKey } from "./dates";

export type ReportReader = Pick<ReportingDatabase, "select">;
export function assertBounded<T>(rows: T[], label: string): T[] {
  if (rows.length > REPORT_ROW_LIMIT)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `تجاوز ${label} حد ${REPORT_ROW_LIMIT} سجل؛ ضيّق الفترة أو نطاق الفروع. لم يُعرض تقرير أو إجمالي مبتور.`,
    });
  return rows;
}
export function requireIntegrity(
  condition: unknown,
  label: string
): asserts condition {
  if (!condition)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `تعذر حساب تقرير دقيق: ${label}. راجع السجلات مع الإدارة.`,
    });
}

export const deviceSelection = {
  company: inventoryDevices.company,
  model: inventoryDevices.model,
  color: inventoryDevices.color,
  capacity: inventoryDevices.capacity,
  condition: inventoryDevices.condition,
};
type DeviceDimensions = {
  company: string | null;
  model: string | null;
  color: string | null;
  capacity: string | null;
  condition: "new" | "used" | null;
};
export function reportDevice(
  row: DeviceDimensions & { deviceId: number; imei: string }
): ReportDevice {
  requireIntegrity(
    row.company !== null && row.model !== null && row.condition !== null,
    `بيانات الجهاز ${row.imei} غير مكتملة`
  );
  return {
    deviceId: row.deviceId,
    imei: row.imei,
    company: row.company,
    model: row.model,
    color: row.color,
    capacity: row.capacity,
    condition: row.condition,
  };
}
export function branchName(branches: ReportBranch[], id: number): string {
  const branch = branches.find(branch => branch.id === id);
  requireIntegrity(branch, "فرع السجل غير متاح ضمن نطاق التقرير");
  return branch.name;
}
export async function readBranches(
  db: ReportReader,
  ids: number[]
): Promise<ReportBranch[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: branches.id, name: branches.name, code: branches.code })
    .from(branches)
    .where(inArray(branches.id, ids))
    .orderBy(branches.id)
    .limit(REPORT_ROW_LIMIT + 1);
  return assertBounded(rows, "الفروع");
}

export type TradingRecords = {
  sales: ReportSale[];
  purchases: ReportPurchase[];
  returns: ReportReturn[];
  inventoryCurrent: ReportInventorySnapshot[];
};
export async function readTradingRecords(
  db: ReportReader,
  ids: number[],
  authorizedBranches: ReportBranch[],
  range: ReportRange
): Promise<TradingRecords> {
  if (!ids.length)
    return { sales: [], purchases: [], returns: [], inventoryCurrent: [] };
  const start = new Date(range.start),
    end = new Date(range.end);
  const saleWhere = and(
    inArray(sales.branchId, ids),
    inArray(sales.status, ["completed", "pending_sync", "returned"]),
    gte(sales.soldAt, start),
    lt(sales.soldAt, end)
  );
  const purchaseWhere = and(
    inArray(purchases.branchId, ids),
    inArray(purchases.status, ["completed", "pending_sync"]),
    gte(purchases.purchasedAt, start),
    lt(purchases.purchasedAt, end)
  );
  const returnWhere = and(
    inArray(salesReturns.branchId, ids),
    gte(salesReturns.createdAt, start),
    lt(salesReturns.createdAt, end)
  );
  // Every materialized stream is capped at cap+1 and errors before any totals are returned.
  // Customer tables, identityNumber, provider references and audit payloads are never selected.
  const [
    saleRows,
    itemRows,
    paymentRows,
    purchaseRows,
    returnRows,
    inventoryRows,
  ] = await Promise.all([
    db
      .select({
        id: sales.id,
        transactionId: sales.transactionId,
        branchId: sales.branchId,
        totalHalala: sales.totalHalala,
        status: sales.status,
        soldAt: sales.soldAt,
        employeeName: users.name,
      })
      .from(sales)
      .leftJoin(users, eq(users.id, sales.createdBy))
      .where(saleWhere)
      .orderBy(desc(sales.soldAt), desc(sales.id))
      .limit(REPORT_ROW_LIMIT + 1),
    db
      .select({
        id: saleItems.id,
        saleId: saleItems.saleId,
        deviceId: saleItems.deviceId,
        imei: saleItems.imei,
        unitPriceHalala: saleItems.unitPriceHalala,
        costHalala: saleItems.costHalala,
        ...deviceSelection,
      })
      .from(saleItems)
      .innerJoin(sales, eq(saleItems.saleId, sales.id))
      .leftJoin(inventoryDevices, eq(inventoryDevices.id, saleItems.deviceId))
      .where(saleWhere)
      .orderBy(saleItems.id)
      .limit(REPORT_ROW_LIMIT + 1),
    db
      .select({
        id: payments.id,
        saleId: payments.saleId,
        method: payments.method,
        amountHalala: payments.amountHalala,
        status: payments.status,
      })
      .from(payments)
      .innerJoin(sales, eq(payments.saleId, sales.id))
      .where(saleWhere)
      .orderBy(payments.id)
      .limit(REPORT_ROW_LIMIT + 1),
    db
      .select({
        id: purchases.id,
        transactionId: purchases.transactionId,
        branchId: purchases.branchId,
        deviceId: purchases.deviceId,
        imei: purchases.imei,
        costHalala: purchases.costHalala,
        paymentMethod: purchases.paymentMethod,
        status: purchases.status,
        purchasedAt: purchases.purchasedAt,
        employeeName: users.name,
        ...deviceSelection,
      })
      .from(purchases)
      .leftJoin(inventoryDevices, eq(inventoryDevices.id, purchases.deviceId))
      .leftJoin(users, eq(users.id, purchases.createdBy))
      .where(purchaseWhere)
      .orderBy(desc(purchases.purchasedAt), desc(purchases.id))
      .limit(REPORT_ROW_LIMIT + 1),
    db
      .select({
        id: salesReturns.id,
        saleId: salesReturns.saleId,
        saleItemId: salesReturns.saleItemId,
        deviceId: salesReturns.deviceId,
        imei: salesReturns.imei,
        branchId: salesReturns.branchId,
        returnedAt: salesReturns.createdAt,
        disposition: salesReturns.disposition,
        employeeName: users.name,
        transactionId: sales.transactionId,
        unitPriceHalala: saleItems.unitPriceHalala,
        costHalala: saleItems.costHalala,
        ...deviceSelection,
      })
      .from(salesReturns)
      .leftJoin(sales, eq(sales.id, salesReturns.saleId))
      .leftJoin(
        saleItems,
        and(
          eq(saleItems.id, salesReturns.saleItemId),
          eq(saleItems.saleId, salesReturns.saleId),
          eq(saleItems.deviceId, salesReturns.deviceId),
          eq(saleItems.imei, salesReturns.imei)
        )
      )
      .leftJoin(
        inventoryDevices,
        eq(inventoryDevices.id, salesReturns.deviceId)
      )
      .leftJoin(users, eq(users.id, salesReturns.createdBy))
      .where(returnWhere)
      .orderBy(desc(salesReturns.createdAt), desc(salesReturns.id))
      .limit(REPORT_ROW_LIMIT + 1),
    db
      .select({
        branchId: inventoryDevices.branchId,
        availableDevices:
          sql<number>`sum(case when ${inventoryDevices.status} = 'available' then 1 else 0 end)`.mapWith(
            Number
          ),
        availableCostHalala:
          sql<number>`sum(case when ${inventoryDevices.status} = 'available' then ${inventoryDevices.costHalala} else 0 end)`.mapWith(
            Number
          ),
        reservedDevices:
          sql<number>`sum(case when ${inventoryDevices.status} = 'reserved' then 1 else 0 end)`.mapWith(
            Number
          ),
        reservedCostHalala:
          sql<number>`sum(case when ${inventoryDevices.status} = 'reserved' then ${inventoryDevices.costHalala} else 0 end)`.mapWith(
            Number
          ),
      })
      .from(inventoryDevices)
      .where(inArray(inventoryDevices.branchId, ids))
      .groupBy(inventoryDevices.branchId),
  ]);
  assertBounded(saleRows, "فواتير البيع");
  assertBounded(itemRows, "بنود البيع");
  assertBounded(paymentRows, "مدفوعات البيع");
  assertBounded(purchaseRows, "المشتريات");
  assertBounded(returnRows, "المرتجعات");
  const itemsBySale = new Map<number, typeof itemRows>();
  for (const row of itemRows) {
    const list = itemsBySale.get(row.saleId) ?? [];
    list.push(row);
    itemsBySale.set(row.saleId, list);
  }
  const paymentsBySale = new Map<number, typeof paymentRows>();
  for (const row of paymentRows) {
    const list = paymentsBySale.get(row.saleId) ?? [];
    list.push(row);
    paymentsBySale.set(row.saleId, list);
  }
  const reportSales: ReportSale[] = saleRows.map(row => {
    const items = (itemsBySale.get(row.id) ?? []).map(item => ({
      ...reportDevice(item),
      id: item.id,
      unitPriceHalala: item.unitPriceHalala,
      costHalala: item.costHalala,
      grossProfitHalala: item.unitPriceHalala - item.costHalala,
    }));
    requireIntegrity(
      items.length > 0,
      `الفاتورة ${row.transactionId} بلا بنود`
    );
    const grossHalala = items.reduce(
      (sum, item) => sum + item.unitPriceHalala,
      0
    );
    const costHalala = items.reduce((sum, item) => sum + item.costHalala, 0);
    requireIntegrity(
      row.totalHalala <= grossHalala,
      `مستحق الفاتورة ${row.transactionId} يتجاوز أسعار بنودها`
    );
    const salePayments: ReportPayment[] = (
      paymentsBySale.get(row.id) ?? []
    ).map(payment => ({
      id: payment.id,
      method: payment.method,
      amountHalala: payment.amountHalala,
      status: payment.status,
      evidence: "recorded",
      source: "sale",
      collectedAt: null,
    }));
    return {
      id: row.id,
      transactionId: row.transactionId,
      branchId: row.branchId,
      branchName: branchName(authorizedBranches, row.branchId),
      soldAt: row.soldAt.toISOString(),
      date: saudiDateKey(row.soldAt),
      employeeName: row.employeeName ?? "اسم الموظف غير مسجل",
      status: row.status as ReportSale["status"],
      items,
      payments: salePayments,
      grossHalala,
      costHalala,
      grossProfitHalala: grossHalala - costHalala,
      dueHalala: row.totalHalala,
      tradeInCreditHalala: grossHalala - row.totalHalala,
      recordedPaymentHalala: salePayments
        .filter(payment => payment.status !== "failed")
        .reduce((sum, payment) => sum + payment.amountHalala, 0),
      pendingPaymentHalala: salePayments
        .filter(payment => payment.status === "pending")
        .reduce((sum, payment) => sum + payment.amountHalala, 0),
    };
  });
  const reportPurchases: ReportPurchase[] = purchaseRows.map(row => ({
    ...reportDevice(row),
    id: row.id,
    transactionId: row.transactionId,
    branchId: row.branchId,
    branchName: branchName(authorizedBranches, row.branchId),
    purchasedAt: row.purchasedAt.toISOString(),
    date: saudiDateKey(row.purchasedAt),
    employeeName: row.employeeName ?? "اسم الموظف غير مسجل",
    costHalala: row.costHalala,
    paymentMethod: row.paymentMethod,
    paymentLabel: purchasePaymentLabel(row.transactionId, row.paymentMethod),
    isTradeIn: isTradeInPurchase(row.transactionId, row.paymentMethod),
    status: row.status as ReportPurchase["status"],
  }));
  const reportReturns: ReportReturn[] = returnRows.map(row => {
    requireIntegrity(
      row.transactionId !== null &&
        row.unitPriceHalala !== null &&
        row.costHalala !== null,
      `المرتجع ${row.id} لا يرتبط ببند بيع كامل`
    );
    return {
      ...reportDevice(row),
      id: row.id,
      saleId: row.saleId,
      saleItemId: row.saleItemId,
      transactionId: row.transactionId,
      branchId: row.branchId,
      branchName: branchName(authorizedBranches, row.branchId),
      returnedAt: row.returnedAt.toISOString(),
      date: saudiDateKey(row.returnedAt),
      employeeName: row.employeeName ?? "اسم الموظف غير مسجل",
      disposition: row.disposition,
      unitPriceHalala: row.unitPriceHalala,
      costHalala: row.costHalala,
      grossProfitReversalHalala: row.unitPriceHalala - row.costHalala,
      cashRefundRecorded: false,
    };
  });
  const inventoryCurrent: ReportInventorySnapshot[] = ids.map(branchId => {
    const stock = inventoryRows.find(row => row.branchId === branchId);
    return {
      branchId,
      availableDevices: stock?.availableDevices ?? 0,
      availableCostHalala: stock?.availableCostHalala ?? 0,
      reservedDevices: stock?.reservedDevices ?? 0,
      reservedCostHalala: stock?.reservedCostHalala ?? 0,
    };
  });
  return {
    sales: reportSales,
    purchases: reportPurchases,
    returns: reportReturns,
    inventoryCurrent,
  };
}
