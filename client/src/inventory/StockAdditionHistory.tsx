import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { formatSar } from "@/lib/money";
import { stockAdditionLabels } from "@shared/stockAddition";
function today() {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
}
export default function StockAdditionHistory({
  branchId,
  online,
}: {
  branchId: number;
  online: boolean;
}) {
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [selected, setSelected] = useState<number | null>(null);
  const list = trpc.stockAdditions.list.useQuery(
    { branchId, from, to },
    { enabled: online && from <= to, retry: false }
  );
  const detail = trpc.stockAdditions.detail.useQuery(
    { stockAdditionId: selected ?? 1 },
    { enabled: online && selected !== null, retry: false }
  );
  return (
    <section className="panel" style={{ marginTop: 20 }}>
      <div className="panel-heading">
        <div>
          <h3>سجل إضافة المخزون</h3>
          <p>
            إضافات مستقلة عن شراء العملاء. الموظف يرى إضافاته فقط؛ تقارير
            التكلفة العامة تبقى للمدير المخول.
          </p>
        </div>
      </div>
      <div className="filters-row">
        <label className="form-field">
          <span>من — توقيت السعودية</span>
          <input
            type="date"
            value={from}
            onChange={e => {
              setFrom(e.target.value);
              setSelected(null);
            }}
          />
        </label>
        <label className="form-field">
          <span>إلى</span>
          <input
            type="date"
            value={to}
            onChange={e => {
              setTo(e.target.value);
              setSelected(null);
            }}
          />
        </label>
      </div>
      {!online ? (
        <p className="form-hint">
          السجل المركزي غير متاح دون اتصال؛ العمليات المحلية تنتظر المزامنة.
        </p>
      ) : list.error ? (
        <p className="error-inline">{list.error.message}</p>
      ) : list.isPending ? (
        <p>جارٍ قراءة الإضافات…</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الجهاز وIMEI</th>
                <th>التاريخ والمنفذ</th>
                <th>التكلفة</th>
                <th>السبب</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map(row => (
                <tr key={row.id}>
                  <td>
                    {row.company} {row.model}
                    <small className="imei" style={{ display: "block" }}>
                      {row.imei}
                    </small>
                  </td>
                  <td>
                    {new Intl.DateTimeFormat("ar-SA", {
                      dateStyle: "short",
                      timeStyle: "short",
                      timeZone: "Asia/Riyadh",
                    }).format(new Date(row.addedAt))}
                    <small style={{ display: "block" }}>
                      {row.employeeName}
                    </small>
                  </td>
                  <td>{formatSar(row.costHalala)}</td>
                  <td>{row.reason}</td>
                  <td>
                    <button
                      className="button small"
                      onClick={() => setSelected(row.id)}
                    >
                      التفاصيل والدفعات
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.data?.length && (
            <p className="form-hint">
              لا إضافات ضمن هذه الفترة ونطاق صلاحياتك.
            </p>
          )}
        </div>
      )}
      {selected && (
        <section className="notice" style={{ marginTop: 16 }}>
          <div>
            <button className="button small" onClick={() => setSelected(null)}>
              إغلاق التفاصيل
            </button>
            {detail.error ? (
              <p className="error-inline">{detail.error.message}</p>
            ) : detail.data ? (
              <>
                <h4>إضافة مخزون #{detail.data.id}</h4>
                <p dir="ltr">{detail.data.transactionId}</p>
                <p>
                  {detail.data.company} {detail.data.model} ·{" "}
                  {detail.data.capacity} · {detail.data.color} ·{" "}
                  {detail.data.condition === "new" ? "جديد" : "مستخدم"}
                </p>
                <p className="imei">{detail.data.imei}</p>
                <p>
                  المنفذ: {detail.data.employeeName} · السبب:{" "}
                  {detail.data.reason}
                </p>
                <p>
                  التكلفة {formatSar(detail.data.costHalala)} · السعر المقترح{" "}
                  {detail.data.suggestedPriceHalala === null
                    ? "غير مسجل"
                    : formatSar(detail.data.suggestedPriceHalala)}
                </p>
                {detail.data.payments.map(p => (
                  <p key={p.id}>
                    {stockAdditionLabels[p.method]}: {formatSar(p.amountHalala)}
                  </p>
                ))}
                <p className="form-hint">
                  دفعات فعلية مسجلة يدوياً. لا تثبت هذه الشاشة تسوية بنك أو مزود
                  ولا تُكرر كمصروف يدوي.
                </p>
              </>
            ) : (
              <p>جارٍ تحميل التفاصيل…</p>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
