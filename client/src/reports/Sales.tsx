import type { ReportData, ReportSale, ReportSaleItem } from "@shared/reporting";
import { ChevronDown, ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { count, dateLabel, money } from "./format";
import {
  DeviceCell,
  PaginatedTable,
  Panel,
  PaymentChip,
  ReportEmpty,
  StatusChip,
  type Column,
} from "./primitives";

type DeviceRow = ReportSaleItem & { invoice: ReportSale };
export function Sales({
  report,
  focusedInvoice,
}: {
  report: ReportData;
  focusedInvoice?: number;
}) {
  const [view, setView] = useState<"invoices" | "devices">("invoices");
  const [selected, setSelected] = useState<number | undefined>(focusedInvoice);
  useEffect(() => {
    if (focusedInvoice) {
      setSelected(focusedInvoice);
      setView("invoices");
    }
  }, [focusedInvoice]);
  const rows = useMemo(
    () =>
      report.sales.flatMap(invoice =>
        invoice.items.map(item => ({ ...item, invoice }))
      ),
    [report.sales]
  );
  const columns: Column<DeviceRow>[] = [
    {
      key: "device",
      title: "الجهاز / IMEI",
      render: row => <DeviceCell device={row} />,
    },
    {
      key: "invoice",
      title: "الفاتورة / التاريخ",
      render: row => (
        <div className="r-cell-stack">
          <b dir="auto">{row.invoice.transactionId}</b>
          <small>{dateLabel(row.invoice.soldAt, true)}</small>
        </div>
      ),
    },
    {
      key: "staff",
      title: "الموظف / الفرع",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.invoice.employeeName}</span>
          <small>{row.invoice.branchName}</small>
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
      key: "price",
      title: "سعر البيع",
      className: "r-table-number",
      render: row => money(row.unitPriceHalala),
    },
    {
      key: "profit",
      title: "الربح الإجمالي",
      className: "r-table-number",
      render: row => money(row.grossProfitHalala),
    },
    {
      key: "payment",
      title: "دفعات الفاتورة",
      render: row => (
        <button
          className="r-context-link"
          onClick={() => {
            setSelected(row.invoice.id);
            setView("invoices");
          }}
        >
          تفاصيل الدفع مرة واحدة
        </button>
      ),
    },
  ];
  return (
    <Panel
      title="المبيعات المسجلة"
      note="قيمة الجهاز لا تتكرر بتقسيم الدفع. البحث عن جهاز يعرض فاتورته كاملة مع بقية أجهزتها ومدفوعاتها."
      action={
        <div className="r-view-switch" role="group" aria-label="عرض المبيعات">
          <button
            className={view === "invoices" ? "is-active" : ""}
            aria-pressed={view === "invoices"}
            onClick={() => setView("invoices")}
          >
            الفواتير
          </button>
          <button
            className={view === "devices" ? "is-active" : ""}
            aria-pressed={view === "devices"}
            onClick={() => setView("devices")}
          >
            كل جهاز
          </button>
        </div>
      }
    >
      <p className="r-section-note">
        الربح هنا قبل عكس مرتجعات الفترة. البطاقة الرئيسية تعرض الربح الإجمالي
        المعدّل. المستحق بعد الاستبدال ليس دليلاً على التحصيل أو مبلغاً غير
        مدفوع.
      </p>
      {view === "devices" ? (
        <PaginatedTable
          rows={rows}
          columns={columns}
          rowKey={row => `${row.invoice.id}:${row.id}`}
          caption="تفاصيل الأجهزة المباعة"
        />
      ) : (
        <InvoiceList invoices={report.sales} selected={selected} />
      )}
    </Panel>
  );
}
function InvoiceList({
  invoices,
  selected,
}: {
  invoices: ReportSale[];
  selected?: number;
}) {
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(1);
  const selectedIndex = selected
    ? invoices.findIndex(invoice => invoice.id === selected)
    : -1;
  useEffect(() => {
    if (selectedIndex >= 0) setPage(Math.floor(selectedIndex / size) + 1);
  }, [selectedIndex, size]);
  useEffect(() => {
    if (selectedIndex < 0) setPage(1);
  }, [invoices, selectedIndex]);
  const pages = Math.max(1, Math.ceil(invoices.length / size));
  const current = Math.min(page, pages);
  if (!invoices.length)
    return <ReportEmpty title="لا فواتير بيع ضمن التصفية" />;
  return (
    <>
      {invoices.slice((current - 1) * size, current * size).map(invoice => (
        <Invoice
          key={invoice.id}
          invoice={invoice}
          expanded={invoice.id === selected}
        />
      ))}
      <nav className="r-pagination" aria-label="صفحات الفواتير">
        <span>
          {count(invoices.length)} فاتورة · صفحة {count(current)} من{" "}
          {count(pages)}
        </span>
        <label>
          فواتير الصفحة
          <select
            aria-label="عدد الفواتير في الصفحة"
            value={size}
            onChange={event => {
              setSize(Number(event.target.value));
              setPage(1);
            }}
          >
            <option value={25}>٢٥</option>
            <option value={50}>٥٠</option>
          </select>
        </label>
        <div>
          <button
            className="r-icon-button"
            disabled={current === 1}
            aria-label="صفحة الفواتير السابقة"
            onClick={() => setPage(current - 1)}
          >
            <ChevronRight size={17} />
          </button>
          <button
            className="r-icon-button"
            disabled={current === pages}
            aria-label="صفحة الفواتير التالية"
            onClick={() => setPage(current + 1)}
          >
            <ChevronLeft size={17} />
          </button>
        </div>
      </nav>
    </>
  );
}
function Invoice({
  invoice,
  expanded,
}: {
  invoice: ReportSale;
  expanded: boolean;
}) {
  return (
    <details
      className="r-invoice"
      open={expanded || undefined}
      id={`r-invoice-${invoice.id}`}
    >
      <summary>
        <div className="r-invoice-heading">
          <span>
            <FileText size={17} />
          </span>
          <div>
            <b dir="auto">{invoice.transactionId}</b>
            <small>
              {dateLabel(invoice.soldAt, true)} · {invoice.branchName} ·{" "}
              {invoice.employeeName} · {count(invoice.items.length)} جهاز
            </small>
          </div>
        </div>
        <div className="r-invoice-total">
          <strong>{money(invoice.grossHalala)}</strong>
          <ChevronDown className="r-invoice-chevron" size={17} />
        </div>
      </summary>
      <div className="r-invoice-content">
        <StatusChip tone={invoice.status === "completed" ? "good" : "warn"}>
          {invoice.status === "returned"
            ? "مرتجعة"
            : invoice.status === "pending_sync"
              ? "بانتظار المزامنة"
              : "فاتورة مسجلة"}
        </StatusChip>
        <div
          className="r-table-scroll"
          style={{ marginTop: 12 }}
          role="region"
          aria-label={`أجهزة الفاتورة ${invoice.transactionId}`}
          tabIndex={0}
        >
          <table className="r-table">
            <caption className="r-sr-only">
              الأجهزة الفردية دون توزيع دفعات الفاتورة عليها
            </caption>
            <thead>
              <tr>
                <th scope="col">الجهاز / IMEI</th>
                <th scope="col">تكلفة الشراء</th>
                <th scope="col">سعر البيع</th>
                <th scope="col">الربح الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.map(item => (
                <tr key={item.id}>
                  <td>
                    <DeviceCell device={item} />
                  </td>
                  <td className="r-table-number">{money(item.costHalala)}</td>
                  <td className="r-table-number">
                    {money(item.unitPriceHalala)}
                  </td>
                  <td className="r-table-number">
                    {money(item.grossProfitHalala)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="r-invoice-totals">
          <span>
            قيمة الأجهزة<strong>{money(invoice.grossHalala)}</strong>
          </span>
          <span>
            رصيد الاستبدال — غير نقدي
            <strong>{money(invoice.tradeInCreditHalala)}</strong>
          </span>
          <span>
            المستحق بعد الاستبدال<strong>{money(invoice.dueHalala)}</strong>
          </span>
          <span>
            المدفوعات المسجلة
            <strong>{money(invoice.recordedPaymentHalala)}</strong>
          </span>
          <span>
            دفعات بحالة انتظار
            <strong>{money(invoice.pendingPaymentHalala)}</strong>
          </span>
        </div>
        <div className="r-payments" aria-label="دفعات الفاتورة مرة واحدة">
          {invoice.payments.map(payment => (
            <PaymentChip
              key={payment.id}
              method={payment.method}
              amount={payment.amountHalala}
              status={payment.evidence}
              transactionStatus={payment.status}
              source={payment.source}
            />
          ))}
        </div>
        {!invoice.payments.length && (
          <p className="r-muted" style={{ marginTop: 12 }}>
            لا توجد دفعات مرتبطة بهذه الفاتورة في السجلات.
          </p>
        )}
        <p className="r-disclaimer">
          دفعات «تحصيل بيع معلق» محصلة سابقاً وليست قبضاً جديداً عند إصدار
          الفاتورة. هذا كشف تشغيلي وليس ادعاء بإصدار فاتورة ضريبية نهائية أو
          تسوية مزود.
        </p>
      </div>
    </details>
  );
}
