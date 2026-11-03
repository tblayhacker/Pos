import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { ReportData } from "../../../shared/reporting";
import { ACCOUNT_STATUS_KEY, type AccountStatus } from "@/account/api";
import DashboardPage from "@/pages/DashboardPage";
import { CashReport } from "./CashReport";
import { PaginatedTable, PaymentChip } from "./primitives";

const html = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element);
describe("report view safeguards (static synthetic render only)", () => {
  it("blocks employee access before any report query or cost/profit view", () => {
    const client = new QueryClient();
    const account: AccountStatus = {
      user: {
        id: 7,
        name: "حساب اختبار",
        email: null,
        role: "user",
        username: "synthetic.employee",
        accountRole: "employee",
        accountStatus: "active",
        emailVerified: false,
        hasPin: true,
      },
      locked: false,
      hasSession: true,
      canBootstrapOwner: false,
      mailConfigured: false,
      pinLength: 4,
      idleMinutes: 5,
    };
    client.setQueryData(ACCOUNT_STATUS_KEY, account);
    const rendered = html(
      createElement(
        QueryClientProvider,
        { client },
        createElement(DashboardPage, {
          branches: [],
          branchId: 0,
          online: true,
        })
      )
    );
    expect(rendered).toContain("تقارير الإدارة غير متاحة لحساب الموظف");
    expect(rendered).not.toContain("تصدير Excel");
    expect(rendered).not.toContain("الربح الإجمالي المعدّل");
    client.clear();
  });
  it("does not treat missing opening balances as zero and passes the contextual branch", () => {
    const report = {
      branches: [{ id: 7, name: "فرع اختبار", code: "TEST" }],
      cash: {
        date: "2026-11-02",
        scope: "branch_day_unfiltered",
        branches: [
          {
            branchId: 7,
            branchName: "فرع اختبار",
            date: "2026-11-02",
            openingHalala: null,
            expectedHalala: null,
            actualHalala: null,
            varianceHalala: null,
            salesCashHalala: 0,
            purchasesCashHalala: 0,
            pendingCollectionsCashHalala: 0,
            otherReceiptsHalala: 0,
            expensesHalala: 0,
            withdrawalsHalala: 0,
            closingExpectedHalala: null,
            refundsHalala: 0,
            status: "not_opened",
            closingId: null,
            closedAt: null,
            needsReview: false,
          },
        ],
      },
    } as ReportData;
    const rendered = html(createElement(CashReport, { report }));
    expect(rendered).toContain("غير مسجل — لا يفترض صفراً");
    expect(rendered).toContain("غير معلوم دون افتتاح");
    expect(rendered).toContain("date=2026-11-02&amp;branch=7");
    expect(rendered).toContain("ليس مجموع أيام الفترة");
  });
  it("separates recorded/manual review/provider evidence and failed payment state", () => {
    const recorded = html(
      createElement(PaymentChip, {
        method: "mada_model",
        amount: 100,
        status: "recorded",
        transactionStatus: "completed",
      })
    );
    expect(recorded).toContain("مسجل فقط");
    expect(recorded).not.toContain("مؤكد من المزود");
    const manual = html(
      createElement(PaymentChip, {
        method: "mada_model",
        amount: 100,
        status: "manual_reviewed",
        transactionStatus: "completed",
      })
    );
    expect(manual).toContain("مراجع يدوياً");
    expect(manual).not.toContain("مؤكد من المزود");
    const failed = html(
      createElement(PaymentChip, {
        method: "cash",
        amount: 100,
        status: "provider_confirmed",
        transactionStatus: "failed",
      })
    );
    expect(failed).toContain("فاشلة · مستبعدة");
    expect(failed).not.toContain("مؤكد من المزود");
  });
  it("renders only the first 25 device rows with an explicit 25/50 selector", () => {
    const rows = Array.from({ length: 26 }, (_, index) => ({
      id: index + 1,
      name: `synthetic-row-${index + 1}-end`,
    }));
    const rendered = html(
      createElement(PaginatedTable<{ id: number; name: string }>, {
        rows,
        columns: [{ key: "name", title: "الجهاز", render: row => row.name }],
        rowKey: row => row.id,
        caption: "اختبار ترقيم",
      })
    );
    expect(rendered).toContain("synthetic-row-25-end");
    expect(rendered).not.toContain("synthetic-row-26-end");
    expect(rendered).toContain('value="25"');
    expect(rendered).toContain('value="50"');
    expect(rendered).toContain('role="region"');
  });
});
