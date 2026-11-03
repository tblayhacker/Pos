import { ChevronLeft, ChevronRight, FileSearch, Loader2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  conditionLabels,
  confirmationLabels,
  count,
  methodLabels,
  money,
} from "./format";

export function ReportEmpty({
  title = "لا توجد حركة في هذه الفترة",
  children,
}: {
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="r-empty">
      <span className="r-empty-icon">
        <FileSearch size={27} aria-hidden="true" />
      </span>
      <h3>{title}</h3>
      <p>
        {children ??
          "جرّب يوماً آخر أو وسّع الفترة. لا تُعرض أرقام تقديرية أو عمليات محلية لم تصل إلى الخادم."}
      </p>
    </div>
  );
}
export function ReportLoading() {
  return (
    <div className="r-initial-loading" role="status" aria-live="polite">
      <Loader2 className="r-spin" size={24} />
      <h3>نجهّز تقريرك من السجلات</h3>
      <p>يتم التحقق من الفترة والفروع المصرح بها.</p>
      <div className="r-loading-grid">
        {[1, 2, 3, 4].map(n => (
          <div className="r-skeleton" key={n} />
        ))}
      </div>
    </div>
  );
}
export function Panel({
  title,
  note,
  action,
  children,
  className = "",
}: {
  title: string;
  note?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`r-panel ${className}`}>
      <header className="r-panel-heading">
        <div>
          <h3>{title}</h3>
          {note && <p>{note}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
export function Metric({
  label,
  value,
  detail,
  icon,
  featured = false,
  negative = false,
}: {
  label: string;
  value: ReactNode;
  detail: ReactNode;
  icon: ReactNode;
  featured?: boolean;
  negative?: boolean;
}) {
  return (
    <article
      className={`r-metric ${featured ? "r-metric-featured" : ""} ${negative ? "r-negative" : ""}`}
    >
      <div className="r-metric-top">
        <span>{label}</span>
        <span className="r-metric-icon">{icon}</span>
      </div>
      <strong className="r-metric-value">{value}</strong>
      <p>{detail}</p>
    </article>
  );
}
export function PaymentChip({
  method,
  amount,
  status,
  transactionStatus,
  source,
}: {
  method: string;
  amount: number;
  status?: string | null;
  transactionStatus?: string;
  source?: string;
}) {
  return (
    <span className="r-payment-chip">
      <span>{methodLabels[method] ?? method}</span>
      <b>{money(amount)}</b>
      {transactionStatus === "failed" ? (
        <small>فاشلة · مستبعدة</small>
      ) : (
        <>
          {transactionStatus === "pending" && <small>بانتظار التحقق</small>}
          {status && (
            <small>{confirmationLabels[status] ?? "حالة غير محددة"}</small>
          )}
        </>
      )}
      {source === "pending_sale" && <small>تحصيل بيع معلق سابق</small>}
    </span>
  );
}
export function StatusChip({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "danger";
}) {
  return <span className={`r-chip r-chip-${tone}`}>{children}</span>;
}
export type DeviceShape = {
  company?: string | null;
  model?: string | null;
  capacity?: string | null;
  color?: string | null;
  condition?: string | null;
  imei?: string | null;
};
export function DeviceCell({ device }: { device: DeviceShape }) {
  return (
    <div className="r-device">
      <strong>
        {[device.company, device.model].filter(Boolean).join(" ") ||
          "جهاز غير موصوف"}
      </strong>
      <span>
        {[
          device.capacity,
          device.color,
          device.condition
            ? (conditionLabels[device.condition] ?? device.condition)
            : null,
        ]
          .filter(Boolean)
          .join(" · ") || "تفاصيل غير مسجلة"}
      </span>
      {device.imei && <code dir="ltr">{device.imei}</code>}
    </div>
  );
}
export type Column<T> = {
  key: string;
  title: string;
  render: (row: T) => ReactNode;
  className?: string;
};
export function PaginatedTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  emptyTitle,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  caption: string;
  emptyTitle?: string;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const id = useId();
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    setPage(1);
  }, [size, rows]);
  if (!rows.length) return <ReportEmpty title={emptyTitle} />;
  return (
    <>
      <div
        className="r-table-scroll"
        role="region"
        aria-label={caption}
        tabIndex={0}
      >
        <table className="r-table">
          <caption className="r-sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map(col => (
                <th key={col.key} scope="col" className={col.className}>
                  {col.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice((safePage - 1) * size, safePage * size).map(row => (
              <tr key={rowKey(row)}>
                {columns.map(col => (
                  <td key={col.key} className={col.className}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav className="r-pagination" aria-label={`صفحات ${caption}`}>
        <span>
          {count((safePage - 1) * size + 1)}–
          {count(Math.min(safePage * size, rows.length))} من{" "}
          {count(rows.length)}
        </span>
        <label htmlFor={id}>
          عدد الصفوف
          <select
            id={id}
            value={size}
            onChange={event => setSize(Number(event.target.value))}
          >
            <option value={25}>٢٥</option>
            <option value={50}>٥٠</option>
          </select>
        </label>
        <div>
          <button
            className="r-icon-button"
            disabled={safePage <= 1}
            onClick={() => setPage(safePage - 1)}
            aria-label="الصفحة السابقة"
          >
            <ChevronRight size={17} />
          </button>
          <span>
            {count(safePage)} / {count(totalPages)}
          </span>
          <button
            className="r-icon-button"
            disabled={safePage >= totalPages}
            onClick={() => setPage(safePage + 1)}
            aria-label="الصفحة التالية"
          >
            <ChevronLeft size={17} />
          </button>
        </div>
      </nav>
    </>
  );
}
