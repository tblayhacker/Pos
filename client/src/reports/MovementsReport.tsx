import type {
  ReportData,
  ReportMovement,
  ReportPendingReceipt,
} from "@shared/reporting";
import { ArrowUpLeft } from "lucide-react";
import { useState } from "react";
import { count, dateLabel, money, movementLabels, stateLabels } from "./format";
import { PaymentBreakdown } from "./Overview";
import {
  DeviceCell,
  PaginatedTable,
  Panel,
  PaymentChip,
  StatusChip,
  type Column,
} from "./primitives";

export function MovementsReport({ report }: { report: ReportData }) {
  const [view, setView] = useState<"current" | "history" | "receipts">(
    "current"
  );
  const movements = report.movements;
  const columns: Column<ReportMovement>[] = [
    {
      key: "device",
      title: "الجهاز / IMEI",
      render: row => <DeviceCell device={row} />,
    },
    {
      key: "status",
      title: "نوع الحركة / الحالة",
      render: row => (
        <div className="r-cell-stack">
          <StatusChip tone={row.kind === "pending_sale" ? "warn" : "neutral"}>
            {movementLabels[row.kind]}
          </StatusChip>
          <small>{stateLabels[row.status] ?? row.status}</small>
          {row.overdue && (
            <StatusChip tone="danger">تجاوز موعد العودة</StatusChip>
          )}
        </div>
      ),
    },
    {
      key: "branch",
      title: "الموظف / الفرع",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.employeeName}</span>
          <small>{row.branchName}</small>
          {row.destinationBranchId && (
            <small>
              إلى{" "}
              {report.branches.find(
                branch => branch.id === row.destinationBranchId
              )?.name ?? "فرع وجهة مخول"}
            </small>
          )}
        </div>
      ),
    },
    {
      key: "recipient",
      title: "الجهة / السبب",
      render: row => (
        <div className="r-cell-stack">
          <span>{row.recipient}</span>
          <small>{row.reason}</small>
        </div>
      ),
    },
    {
      key: "date",
      title: "الخروج / موعد العودة",
      render: row => (
        <div className="r-cell-stack">
          <span>{dateLabel(row.dispatchedAt, true)}</span>
          <small>متوقع: {dateLabel(row.expectedReturnAt, true)}</small>
          {row.resolvedAt && (
            <small>إغلاق: {dateLabel(row.resolvedAt, true)}</small>
          )}
        </div>
      ),
    },
    {
      key: "due",
      title: "مستحق / محصل / متبقٍ",
      render: row =>
        row.kind === "pending_sale" ? (
          <div className="r-cell-stack">
            <span>المستحق: {money(row.dueHalala)}</span>
            <small>صافي المحصل بعد الرد: {money(row.collectedHalala)}</small>
            <small>المراجع/المؤكد قبل الرد: {money(row.confirmedHalala)}</small>
            <small>المبلغ المردود: {money(row.refundedHalala)}</small>
            <b>غير المحصل: {money(row.balanceHalala)}</b>
          </div>
        ) : (
          <span className="r-muted">ليست عملية بيع</span>
        ),
    },
    {
      key: "open",
      title: "التفاصيل",
      render: row => (
        <a className="r-context-link" href={`/movements?movement=${row.id}`}>
          الحركة #{row.id}
        </a>
      ),
    },
  ];
  const receiptColumns: Column<ReportPendingReceipt>[] = [
    {
      key: "date",
      title: "تاريخ التحصيل",
      render: row => dateLabel(row.collectedAt ?? row.date, true),
    },
    {
      key: "imei",
      title: "IMEI",
      render: row => <code dir="ltr">{row.imei}</code>,
    },
    {
      key: "branch",
      title: "الفرع",
      render: row =>
        report.branches.find(branch => branch.id === row.branchId)?.name ??
        "فرع مصرح به",
    },
    {
      key: "payment",
      title: "الوسيلة / المبلغ / دليل المراجعة",
      render: row => (
        <PaymentChip
          method={row.method}
          amount={row.amountHalala}
          status={row.evidence}
          transactionStatus={row.status}
        />
      ),
    },
    {
      key: "movement",
      title: "الحركة",
      render: row => (
        <a
          className="r-context-link"
          href={`/movements?movement=${row.movementId}`}
        >
          #{row.movementId}
        </a>
      ),
    },
  ];
  return (
    <div className="r-stack">
      <Panel
        title="الأجهزة خارج المحل وتحت المتابعة"
        note="الأرصدة المفتوحة الآن مستقلة عن الفترة. التحويل والعهدة والصيانة لا تحقق إيراداً ولا تكلفة شراء جديدة."
        action={
          <a className="r-button" href={`/movements?date=${report.range.to}`}>
            إدارة الحركات <ArrowUpLeft size={15} />
          </a>
        }
      >
        <div className="r-movement-summary">
          <span>
            حالياً خارج المحل: <b>{count(movements.currentOpenTotal)}</b>
          </span>
          <span>
            مستحق البيع المعلق:{" "}
            <b>{money(movements.currentPendingDueHalala)}</b>
          </span>
          <span>
            المحصل المسجل:{" "}
            <b>{money(movements.currentPendingCollectedHalala)}</b>
          </span>
          <span>
            غير المحصل: <b>{money(movements.currentPendingBalanceHalala)}</b>
          </span>
        </div>
        <div
          className="r-view-switch"
          style={{ width: "fit-content", marginBottom: 17 }}
          role="group"
          aria-label="نطاق حركات الأجهزة"
        >
          <button
            className={view === "current" ? "is-active" : ""}
            onClick={() => setView("current")}
            aria-pressed={view === "current"}
          >
            خارج المحل الآن
          </button>
          <button
            className={view === "history" ? "is-active" : ""}
            onClick={() => setView("history")}
            aria-pressed={view === "history"}
          >
            حركات الفترة
          </button>
          <button
            className={view === "receipts" ? "is-active" : ""}
            onClick={() => setView("receipts")}
            aria-pressed={view === "receipts"}
          >
            تحصيلات الفترة
          </button>
        </div>
        <p className="r-section-note">
          {view === "current"
            ? "هذه قائمة حالية حتى وقت التحديث، ولو خرج الجهاز قبل بداية الفترة. تتأثر ببحث IMEI، ولا تضاف كمبيعات للفترة."
            : view === "history"
              ? "أجهزة خرجت أو أغلقت حركتها خلال الفترة المحددة؛ قد يتكرر الجهاز مع قائمة الحالة الحالية ولا يجوز جمع القائمتين كحركات مستقلة."
              : "التحصيل بتاريخ قبضه، منفصل عن مدفوعات فواتير البيع. لا يُعد قبضاً جديداً مرة أخرى عند اعتماد البيع النهائي."}
        </p>
        {view === "receipts" ? (
          <PaginatedTable
            rows={movements.periodReceipts}
            columns={receiptColumns}
            rowKey={row => row.id}
            caption="تحصيلات البيع المعلق خلال الفترة"
            emptyTitle="لا تحصيلات بيع معلق خلال الفترة"
          />
        ) : (
          <PaginatedTable
            rows={
              view === "current" ? movements.currentOpen : movements.history
            }
            columns={columns}
            rowKey={row => row.id}
            caption={
              view === "current"
                ? "الأجهزة المفتوحة حالياً خارج المحل"
                : "حركات الخروج والإغلاق خلال الفترة"
            }
            emptyTitle={
              view === "current"
                ? "لا أجهزة مفتوحة خارج المحل ضمن النطاق"
                : "لا حركات خروج أو إغلاق خلال الفترة"
            }
          />
        )}
      </Panel>
      {view === "receipts" && (
        <Panel
          title="وسائل تحصيل البيع المعلق"
          note="لا تدخل هذه المجاميع في توزيع مدفوعات الفواتير مرة أخرى."
        >
          <PaymentBreakdown rows={movements.receiptBreakdown} />
        </Panel>
      )}
    </div>
  );
}
