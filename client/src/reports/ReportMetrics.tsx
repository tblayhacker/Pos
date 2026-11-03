import type { ReportData } from "@shared/reporting";
import { Banknote, PackageCheck, ShoppingBag, TrendingUp } from "lucide-react";
import { count, money } from "./format";
import { Metric } from "./primitives";

export function ReportMetrics({ report }: { report: ReportData }) {
  const summary = report.summary;
  return (
    <>
      <div className="r-metrics">
        <Metric
          featured
          icon={<Banknote size={19} />}
          label="إجمالي المبيعات"
          value={money(summary.grossSalesHalala)}
          detail={`${count(summary.salesCount)} فاتورة · قبل المرتجعات ويشمل الاستبدال`}
        />
        <Metric
          icon={<ShoppingBag size={19} />}
          label="الأجهزة المشتراة"
          value={`${count(summary.purchasesCount)} جهاز`}
          detail={
            <>
              تكلفة الشراء <b>{money(summary.purchaseCostHalala)}</b>
            </>
          }
        />
        <Metric
          icon={<PackageCheck size={19} />}
          label="الأجهزة المباعة"
          value={`${count(summary.devicesSold)} جهاز`}
          detail={
            <>
              تكلفة المباع <b>{money(summary.salesCostHalala)}</b>
            </>
          }
        />
        <Metric
          icon={<TrendingUp size={19} />}
          label="الربح الإجمالي المعدّل"
          value={money(summary.adjustedGrossProfitHalala)}
          detail="بعد عكس تكلفة وربح المرتجعات · ليس صافي ربح"
          negative={summary.adjustedGrossProfitHalala < 0}
        />
      </div>
      <div className="r-context-strip">
        <div>
          <span>صافي المبيعات بعد المرتجعات</span>
          <strong>{money(summary.netSalesHalala)}</strong>
        </div>
        <div>
          <span>المستحق على الفواتير بعد الاستبدال — ليس غير المدفوع</span>
          <strong>{money(summary.dueHalala)}</strong>
        </div>
        <div>
          <span>رصيد الاستبدال — غير نقدي</span>
          <strong>{money(summary.tradeInCreditHalala)}</strong>
        </div>
        <div>
          <span>
            مرتجعات مسجلة بتاريخ الإرجاع · {count(summary.returnsCount)} جهاز
          </span>
          <strong>{money(summary.returnGrossHalala)}</strong>
        </div>
      </div>
    </>
  );
}
