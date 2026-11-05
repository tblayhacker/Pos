import type { ReportCashSummary, ReportData } from "@shared/reporting";
import { ArrowUpLeft, CircleAlert } from "lucide-react";
import { dateLabel, money, stateLabels } from "./format";
import { Panel, ReportEmpty, StatusChip } from "./primitives";

export function CashReport({ report }: { report: ReportData }) {
  return (
    <Panel
      title={`صندوق يوم ${dateLabel(report.cash.date)}`}
      note="صندوق يوم نهاية الفترة كاملاً لكل فرع؛ ليس مجموع أيام الفترة، ولا يتأثر ببحث IMEI أو الفاتورة."
      action={
        <a
          className="r-button"
          href={`/cash-desk?date=${report.cash.date}${report.branches.length === 1 ? `&branch=${report.branches[0].id}` : ""}`}
        >
          فتح يوم الصندوق <ArrowUpLeft size={15} />
        </a>
      }
    >
      <p className="r-section-note">
        النقد ليس صافي المبيعات ولا الربح. لا يخصم المرتجع المخزني دون رد نقدي
        فعلي، وتحصيلات البيع المعلق لا تتكرر عند اعتماد الفاتورة. التقفيل لقطة
        محفوظة؛ التغييرات المتأخرة تستلزم مراجعة.
      </p>
      {!report.cash.branches.length ? (
        <ReportEmpty title="لا توجد لقطة صندوق متاحة">
          افتح يوم الفرع من شاشة الصندوق. غياب رصيد الافتتاح لا يعني أنه صفر.
        </ReportEmpty>
      ) : (
        <div className="r-cash-grid">
          {report.cash.branches.map(branch => (
            <CashCard
              key={`${branch.branchId}:${branch.date}`}
              branch={branch}
            />
          ))}
        </div>
      )}
      <p className="r-disclaimer">
        مدى وفيزا والتحويل وشركات التقسيط ليست نقداً في الدرج؛ راجع توزيع الدفع
        في النظرة العامة للفترة المحددة، وشاشة الصندوق لمراجعة تسويات اليوم.
      </p>
    </Panel>
  );
}
function CashCard({ branch }: { branch: ReportCashSummary }) {
  return (
    <article className="r-cash-card">
      <header className="r-cash-head">
        <h4>{branch.branchName}</h4>
        <StatusChip
          tone={
            branch.needsReview
              ? "danger"
              : branch.status === "closed"
                ? "good"
                : "warn"
          }
        >
          {branch.status === "not_opened"
            ? "لم يُفتح اليوم"
            : (stateLabels[branch.status] ?? branch.status)}
        </StatusChip>
      </header>
      <div className="r-cash-body">
        {branch.needsReview && (
          <div className="r-alert" style={{ marginBottom: 12 }}>
            <CircleAlert size={16} />
            <div>
              <strong>تحتاج لقطة التقفيل إلى مراجعة</strong>وصلت حركات بعد
              التقفيل؛ لم تُعدّل اللقطة المحفوظة بصمت.
            </div>
          </div>
        )}
        <Line
          label="رصيد الافتتاح"
          value={branch.openingHalala}
          missing="غير مسجل — لا يفترض صفراً"
        />
        <Line label="نقد المبيعات" value={branch.salesCashHalala} />
        <Line
          label="نقد تحصيلات البيع المعلق"
          value={branch.pendingCollectionsCashHalala}
        />
        <Line label="مقبوضات نقدية أخرى" value={branch.otherReceiptsHalala} />
        <Line label="نقد المشتريات (صرف)" value={branch.purchasesCashHalala} />
        <Line label="إضافة مخزون — صرف نقدي مستقل" value={branch.stockAdditionsCashHalala ?? 0} />
        <Line label="مصروفات نقدية" value={branch.expensesHalala} />
        <Line label="سحوبات نقدية" value={branch.withdrawalsHalala} />
        <Line label="ردود نقدية فعلية" value={branch.refundsHalala} />
        <Line
          label="الرصيد النقدي المتوقع حالياً"
          value={branch.expectedHalala}
          missing="غير معلوم دون افتتاح"
          total
        />
        <Line
          label="المتوقع عند آخر تقفيل محفوظ"
          value={branch.closingExpectedHalala}
          missing="لا توجد لقطة تقفيل"
        />
        <Line
          label="النقد المعدود في آخر لقطة"
          value={branch.actualHalala}
          missing="لم يُسجل العد"
        />
        <Line
          label="فرق آخر لقطة محفوظة"
          value={branch.varianceHalala}
          missing="لم يُحسب"
        />
        {branch.closedAt && (
          <p className="r-muted" style={{ marginTop: 12 }}>
            لقطة التقفيل #{branch.closingId} ·{" "}
            {dateLabel(branch.closedAt, true)}
          </p>
        )}
        <a
          className="r-button"
          href={`/cash-desk?date=${branch.date}&branch=${branch.branchId}`}
        >
          مراجعة يوم الفرع <ArrowUpLeft size={14} />
        </a>
      </div>
    </article>
  );
}
function Line({
  label,
  value,
  missing = "غير متاح",
  total = false,
}: {
  label: string;
  value: number | null;
  missing?: string;
  total?: boolean;
}) {
  return (
    <div className={`r-cash-line ${total ? "r-total" : ""}`}>
      <span>{label}</span>
      <strong>{value === null ? missing : money(value)}</strong>
    </div>
  );
}
