import { stockAdditionLabels } from "@shared/stockAddition";
import type {
  ReportData,
  ReportPurchase,
  ReportReturn,
  ReportStockAddition,
} from "@shared/reporting";
import { dateLabel, money } from "./format";
import {
  DeviceCell,
  PaginatedTable,
  Panel,
  StatusChip,
  type Column,
} from "./primitives";

export function Purchases({ report }: { report: ReportData }) {
  const columns: Column<ReportPurchase>[] = [
    {
      key: "device",
      title: "الجهاز / IMEI",
      render: row => <DeviceCell device={row} />,
    },
    {
      key: "invoice",
      title: "مرجع الشراء / التاريخ",
      render: row => (
        <div className="r-cell-stack">
          <b dir="auto">{row.transactionId}</b>
          <small>{dateLabel(row.purchasedAt, true)}</small>
        </div>
      ),
    },
    {
      key: "staff",
      title: "الموظف / الفرع",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.employeeName}</span>
          <small>{row.branchName}</small>
        </div>
      ),
    },
    {
      key: "cost",
      title: "تكلفة الشراء",
      className: "r-table-number",
      render: row => money(row.costHalala),
    },
    {
      key: "payment",
      title: "طريقة الشراء",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.paymentLabel}</span>
          {row.isTradeIn && <StatusChip>رصيد غير نقدي</StatusChip>}
          {row.status === "pending_sync" && (
            <StatusChip tone="warn">بانتظار المزامنة</StatusChip>
          )}
        </div>
      ),
    },
  ];
  return (
    <>
    <StockAdditions report={report} />
    <Panel
      title="الأجهزة المشتراة"
      note="الشراء مستقل عن البيع؛ تحويل الفرع لا ينشئ تكلفة شراء جديدة."
    >
      <p className="r-section-note">
        شراء الأجهزة المستلمة في الاستبدال:{" "}
        {money(report.summary.tradeInPurchaseCostHalala)}. رصيد الاستبدال غير
        نقدي، ولا يُعامل كمبلغ مقبوض أو مصروف بمجرد التسجيل.
      </p>
      <PaginatedTable
        rows={report.purchases}
        columns={columns}
        rowKey={row => row.id}
        caption="تفاصيل المشتريات"
        emptyTitle="لا مشتريات ضمن الفترة والبحث"
      />
    </Panel>
    </>
  );
}
export function StockAdditions({ report }: { report: ReportData }) {
  const columns: Column<ReportStockAddition>[] = [
    { key: "device", title: "الجهاز / IMEI", render: row => <DeviceCell device={row} /> },
    { key: "date", title: "المرجع / التاريخ", render: row => <div className="r-cell-stack"><b>{row.transactionId}</b><small>{dateLabel(row.addedAt, true)}</small></div> },
    { key: "staff", title: "المنفذ / الفرع", render: row => <div className="r-cell-stack"><span>{row.employeeName}</span><small>{row.branchName}</small></div> },
    { key: "cost", title: "تكلفة إضافة المخزون", render: row => money(row.costHalala) },
    { key: "reason", title: "السبب", render: row => row.reason },
    { key: "payments", title: "الدفعات الفعلية", render: row => <details><summary>تفاصيل {row.payments.length} دفعة</summary>{row.payments.map(p => <p key={p.id}>{stockAdditionLabels[p.method]}: {money(p.amountHalala)}</p>)}<small>مسجلة يدوياً، لا إثبات تسوية مزود</small></details> },
  ];
  const rows = report.stockAdditions ?? [];
  return <Panel title="إضافة مخزون — حركة مستقلة" note="ليست مخزوناً افتتاحياً أو شراءً من عميل؛ ترفع المخزون وتصرف نقداً أو مصروف مخزون بنكي مرة واحدة."><p className="r-section-note">{rows.length} جهاز · تكلفة {money(rows.reduce((sum, row) => sum + row.costHalala, 0))}. لا تدخل في إجمالي مشتريات العملاء ولا الإيرادات ولا تُكرر بقيد مصروف يدوي.</p><PaginatedTable rows={rows} columns={columns} rowKey={row => row.id} caption="تفاصيل إضافة المخزون" emptyTitle="لا إضافات مخزون في الفترة والبحث" /></Panel>;
}
const dispositions: Record<ReportReturn["disposition"], string> = {
  restock: "إعادة للمخزون",
  repair: "صيانة",
  damaged: "تالف",
};
export function Returns({ report }: { report: ReportData }) {
  const columns: Column<ReportReturn>[] = [
    {
      key: "device",
      title: "الجهاز / IMEI",
      render: row => <DeviceCell device={row} />,
    },
    {
      key: "invoice",
      title: "مرجع الفاتورة / تاريخ الإرجاع",
      render: row => (
        <div className="r-cell-stack">
          <b dir="auto">{row.transactionId}</b>
          <small>
            فاتورة #{row.saleId} · {dateLabel(row.returnedAt, true)}
          </small>
        </div>
      ),
    },
    {
      key: "staff",
      title: "الموظف / الفرع",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.employeeName}</span>
          <small>{row.branchName}</small>
        </div>
      ),
    },
    {
      key: "price",
      title: "قيمة البيع المعكوسة",
      className: "r-table-number",
      render: row => money(row.unitPriceHalala),
    },
    {
      key: "cost",
      title: "التكلفة التاريخية",
      className: "r-table-number",
      render: row => money(row.costHalala),
    },
    {
      key: "profit",
      title: "عكس الربح الإجمالي",
      className: "r-table-number",
      render: row => money(row.grossProfitReversalHalala),
    },
    {
      key: "disposition",
      title: "المعالجة",
      render: row => (
        <div className="r-cell-stack">
          <StatusChip>{dispositions[row.disposition]}</StatusChip>
          <small>إرجاع مخزني · لا يثبت رد أموال</small>
        </div>
      ),
    },
  ];
  return (
    <Panel
      title="المرتجعات بتاريخ الإرجاع"
      note="قد تخص هذه المرتجعات فواتير بيعت قبل الفترة؛ تظهر هنا بتاريخ تسجيل الإرجاع الفعلي."
    >
      <p className="r-section-note">
        إجمالي قيمة المرتجعات {money(report.summary.returnGrossHalala)} مقابل
        تكلفة تاريخية {money(report.summary.returnCostHalala)}. لا يخصم المرتجع
        من الصندوق دون قيد رد نقدي فعلي.
      </p>
      <PaginatedTable
        rows={report.returns}
        columns={columns}
        rowKey={row => row.id}
        caption="تفاصيل المرتجعات"
        emptyTitle="لا مرتجعات مسجلة في هذه الفترة"
      />
    </Panel>
  );
}
