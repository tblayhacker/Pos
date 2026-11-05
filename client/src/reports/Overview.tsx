import type {
  ReportData,
  ReportInsight,
  ReportPaymentBreakdown,
} from "@shared/reporting";
import { ArrowUpLeft, BadgeInfo, CircleAlert } from "lucide-react";
import {
  count,
  dateLabel,
  installmentMethods,
  methodLabels,
  money,
} from "./format";
import { Panel, ReportEmpty } from "./primitives";

export function Overview({
  report,
  onInsight,
}: {
  report: ReportData;
  onInsight: (insight: ReportInsight) => void;
}) {
  return (
    <div className="r-overview-grid">
      <Panel
        title="إيقاع المبيعات والربح"
        note="صافي المبيعات والربح الإجمالي المعدّل بحسب يوم التسجيل؛ القيم السالبة باللون البرتقالي."
      >
        <DailyChart report={report} />
      </Panel>
      <Panel
        title="كيف سُجلت المدفوعات؟"
        note="مدفوعات الفواتير فقط · رصيد الاستبدال غير نقدي"
      >
        <div id="r-payment-breakdown">
          <PaymentBreakdown rows={report.paymentBreakdown} />
        </div>
        <p className="r-disclaimer">
          «مسجل» لا يعني تأكيد مزود. المراجعة اليدوية مستقلة عن تأكيد المزود؛ لا
          يدل هذا التقرير على اتصال بوابة دفع. تحصيلات البيع المعلق تظهر مستقلة
          في حركة الأجهزة.
        </p>
      </Panel>
      <Panel
        title="ما الذي يحتاج انتباهك؟"
        note="ملاحظات عربية محسوبة من سجلات الخادم، وليست تنبؤات أو تحليلاً مولداً."
        className="r-overview-wide"
      >
        {report.insights.length ? (
          <div className="r-insights">
            {report.insights.map(insight => (
              <button
                className="r-insight"
                key={insight.id}
                onClick={() => onInsight(insight)}
              >
                {insight.severity === "info" ? (
                  <BadgeInfo size={19} />
                ) : (
                  <CircleAlert size={19} />
                )}
                <span>
                  <strong>{insight.title}</strong>
                  <p>{insight.text}</p>
                </span>
                <ArrowUpLeft size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : (
          <p className="r-muted">
            لا توجد ملاحظات إضافية من السجلات ضمن هذا النطاق.
          </p>
        )}
      </Panel>
      <Panel
        title="الفروع في هذه الفترة"
        note="مقارنة ضمن الصلاحيات والفترة والبحث الحالي. المخزون أسفل كل فرع لقطة حالية مستقلة عن التصفية الزمنية."
        className="r-overview-wide"
      >
        <div className="r-branch-grid">
          {report.branchSummaries.map(branch => {
            const stock = report.inventoryCurrent.find(
              row => row.branchId === branch.id
            );
            return (
              <article className="r-branch-card" key={branch.id}>
                <h4>{branch.name}</h4>
                <dl>
                  <div>
                    <dt>إجمالي المبيعات</dt>
                    <dd>{money(branch.summary.grossSalesHalala)}</dd>
                  </div>
                  <div>
                    <dt>الأجهزة المباعة</dt>
                    <dd>{count(branch.summary.devicesSold)}</dd>
                  </div>
                  <div>
                    <dt>المشتريات</dt>
                    <dd>{money(branch.summary.purchaseCostHalala)}</dd>
                  </div>
                  <div>
                    <dt>إضافة مخزون — تكلفة مستقلة</dt><dd>{money((report.stockAdditions ?? []).filter(row => row.branchId === branch.id).reduce((sum, row) => sum + row.costHalala, 0))}</dd>
                  </div>
                  <div>
                    <dt>الربح الإجمالي المعدّل</dt>
                    <dd>{money(branch.summary.adjustedGrossProfitHalala)}</dd>
                  </div>
                </dl>
                <p className="r-disclaimer">
                  المخزون الآن:{" "}
                  {stock
                    ? `${count(stock.availableDevices)} متاح · ${count(stock.reservedDevices)} محجوز`
                    : "لا توجد لقطة متاحة"}
                  {stock && (
                    <>
                      <br />
                      تكلفة المتاح: {money(stock.availableCostHalala)}
                    </>
                  )}
                </p>
              </article>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
function DailyChart({ report }: { report: ReportData }) {
  const rows = report.dailySeries;
  const hasActivity = rows.some(
    row => row.summary.salesCount || row.summary.returnsCount
  );
  if (!hasActivity)
    return (
      <ReportEmpty title="لا مبيعات أو مرتجعات في هذه الفترة">
        يظهر الرسم عند تسجيل حركة فعلية. المشتريات والحركات المفتوحة لها أقسام
        مستقلة.
      </ReportEmpty>
    );
  const max = Math.max(
    1,
    ...rows.flatMap(row => [
      Math.abs(row.summary.netSalesHalala),
      Math.abs(row.summary.adjustedGrossProfitHalala),
    ])
  );
  return (
    <>
      <div className="r-chart-legend">
        <span>
          <i />
          صافي المبيعات
        </span>
        <span>
          <i />
          الربح الإجمالي المعدّل
        </span>
      </div>
      <div className="r-trend-scroll">
        <div
          className="r-trend"
          role="img"
          aria-label={`مخطط يومي لـ${count(rows.length)} يوماً؛ تفاصيل الأرقام متاحة تحت الرسم.`}
        >
          {rows.map((row, index) => (
            <div
              className="r-trend-day"
              key={row.date}
              title={`${dateLabel(row.date)}: صافي ${money(row.summary.netSalesHalala)}؛ ربح ${money(row.summary.adjustedGrossProfitHalala)}`}
            >
              <div className="r-trend-bars">
                <div
                  className={`r-trend-bar ${row.summary.netSalesHalala < 0 ? "r-trend-bar-negative" : ""}`}
                  style={{
                    height: `${(Math.abs(row.summary.netSalesHalala) / max) * 100}%`,
                  }}
                />
                <div
                  className={`r-trend-bar r-trend-bar-profit ${row.summary.adjustedGrossProfitHalala < 0 ? "r-trend-bar-negative" : ""}`}
                  style={{
                    height: `${(Math.abs(row.summary.adjustedGrossProfitHalala) / max) * 100}%`,
                  }}
                />
              </div>
              <span>
                {rows.length <= 14 || index % 5 === 0
                  ? row.date.slice(5).replace("-", "/")
                  : "·"}
              </span>
            </div>
          ))}
        </div>
      </div>
      <details className="r-chart-accessible">
        <summary>عرض القيم اليومية نصياً</summary>
        <dl>
          {rows.map(row => (
            <div key={row.date}>
              <dt>{dateLabel(row.date)}</dt>
              <dd>
                صافي {money(row.summary.netSalesHalala)} · ربح{" "}
                {money(row.summary.adjustedGrossProfitHalala)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
export function PaymentBreakdown({ rows }: { rows: ReportPaymentBreakdown[] }) {
  const populated = rows.filter(row => row.recordedHalala || row.failedHalala);
  const total = populated.reduce((sum, row) => sum + row.recordedHalala, 0);
  if (!populated.length)
    return (
      <ReportEmpty title="لا مدفوعات مسجلة">
        تظهر كل وسيلة بمبلغها الحقيقي، والتقسيط مفصول بحسب الشركة.
      </ReportEmpty>
    );
  const groups = [
    {
      label: "نقد وشبكات وتحويل",
      rows: populated.filter(row => !installmentMethods.has(row.method)),
    },
    {
      label: "التقسيط — كل شركة مستقلة",
      rows: populated.filter(row => installmentMethods.has(row.method)),
    },
  ].filter(group => group.rows.length);
  return (
    <div className="r-payment-groups">
      {groups.map(group => (
        <div key={group.label}>
          <div className="r-payment-group-title">
            <span>{group.label}</span>
            <b>
              {money(
                group.rows.reduce((sum, row) => sum + row.recordedHalala, 0)
              )}
            </b>
          </div>
          {group.rows.map(row => (
            <div className="r-payment-line" key={row.method}>
              <div className="r-payment-line-head">
                <span>{methodLabels[row.method] ?? row.label}</span>
                <strong>{money(row.recordedHalala)}</strong>
              </div>
              <div className="r-payment-bar" aria-hidden="true">
                <span
                  style={{
                    width: `${total ? (row.recordedHalala / total) * 100 : 0}%`,
                  }}
                />
              </div>
              <div className="r-payment-evidence">
                <span>مسجل: {money(row.recordedHalala)}</span>
                {row.unresolvedHalala > 0 && (
                  <span>يحتاج مراجعة: {money(row.unresolvedHalala)}</span>
                )}
                {row.manualReviewedHalala > 0 && (
                  <span>مراجع يدوياً: {money(row.manualReviewedHalala)}</span>
                )}
                {row.providerConfirmedHalala > 0 && (
                  <span>
                    مؤكد من المزود: {money(row.providerConfirmedHalala)}
                  </span>
                )}
                {row.failedHalala > 0 && (
                  <span>فاشل، مستبعد: {money(row.failedHalala)}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
