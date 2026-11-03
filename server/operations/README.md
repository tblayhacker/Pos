# Operations backend integration

This module is additive. No migrations, seeds, live queries or live database writes were executed during implementation. Apply `drizzle/0007_operations_reporting.sql` only after independent review. Existing tables/enums are unchanged; `drizzle/schema.ts` only re-exports the five new tables.

## Exports and routes

Import `{ operationsRouter, cashDeskRouter }` from `server/operations/index.ts` and mount as `appRouter.movements` / `appRouter.cashDesk`. `contracts.ts` contains browser-safe Zod schemas and explicit output interfaces; use type-only imports in the frontend. Do not import `index.ts`, `schema.ts`, `cash.ts` or `domain.ts` into client code.

`operationsRouter` exports:

- `destinations()` → active `{ id, name, code }[]`, only after proving management of an active branch.
- `list({ branchId?, status?, kind?, search?, limit=50, offset=0 })` → `MovementListResult`, including exact `total`, `limit`, `offset`, `lastUpdatedAt` and device/branch/employee details with all payment evidence.
- `detail({ movementId })` → `MovementListItem`, visible to the movement's source or destination branch manager.
- `create({ requestId, branchId, imei, kind, destinationBranchId?, recipientName, reason, dueAt?, expectedAmountHalala? })` → `{ movementId, status, duplicate }`.
- `receive({ movementId, reason? })` → `{ movementId, status: 'received', duplicate }`, destination manager only.
- `returnDevice({ movementId, reason })` → `{ movementId, status: 'returned', duplicate }`, source manager only.
- `recordPayment({ requestId, movementId, method, amountHalala, reference? })` → `{ paymentId, status, duplicate }`.
- `confirmPayment({ paymentId, reference, reason })` → `{ paymentId, status: 'manual_confirmed', duplicate }`.
- `finalizeSale({ movementId, reason, belowCostReason? })` → `{ movementId, saleId, transactionId, duplicate }`.

`cashDeskRouter` exports:

- `preview({ branchId, date })` → `CashPreviewResult`.
- `open({ branchId, date, openingHalala })` → `{ cashDayId, status, duplicate }`.
- `entry({ requestId, branchId, date, category, method, amountHalala, reason, movementId? })` → `{ entryId, duplicate }`.
- `close({ branchId, date, countedHalala, note? })` → `{ closingId, revision, duplicate, preview }`.
- `reopen({ branchId, date, reason })` → `{ cashDayId, previousClosingId, status: 'open' }`.
- `list({ branchId?, from, to, limit=100, offset=0 })` → `CashDayListResult`.

All procedures use `protectedProcedure`; all reads/mutations additionally enforce server-side active-branch manager scope via `server/reporting/access.ts`. Request schemas are strict: settlement status, creator identity or provider confirmation cannot be supplied by the client.

## Table exports

`server/operations/schema.ts` exports `deviceMovements`, `movementPayments`, `cashDays`, `cashEntries`, `cashClosings`, plus inferred row types. They are also exported from `drizzle/schema.ts` and this module's `index.ts`. Request-bearing tables include a server-generated `requestHash`, binding exact logical input and creator to the unique request ID. Hashes are excluded from API responses.

Inventory transitions are only `available → reserved` at dispatch; `reserved → available` at physical return/authorized branch receipt; and `reserved → sold` at explicit sale finalization. No dispatch creates a sale. Transactions serialize movement/payment/finalization transitions with row locks; finalization snapshots historical movement cost, creates one sale/item and legacy payments, links `saleId`, and checks actual branch rights before acknowledging retries.

## Refunds and collections

A recorded payment immediately counts toward cash collection on `paidAt`, but never claims settlement. Every payment must be separately manually confirmed (reference + reason + audit) before finalization; there is no provider integration endpoint. A partial or unconfirmed collection cannot finalize a sale.

A stock return never silently removes collections or cash. For a paid pending sale, first confirm the original collection(s), then record real `cashDesk.entry` refund entries with `movementId`. These are allowed only in the same branch, for an open pending-sale movement, against confirmed remaining amounts in the same payment method. Every method must be fully refunded before `returnDevice` succeeds. The refund's date is the actual manually selected drawer day, not automatically the receipt date. Only method `cash` affects the cash drawer. Once any linked refund starts, new collections/finalization are blocked; remaining original receipts may still be confirmed to complete the refund reconciliation.

Manual entries require an explicitly opened/reopened day. Legacy offline sale receipts and movement collections are not blocked merely because a drawer day is closed. Late sources/status/date changes are detected by source fingerprints rather than changing a saved closing.

## Read-only reporting service

`previewCashDay(db, branchId, date)` and `loadCashSources(db, branchId, date)` are exported from `cash.ts` / `index.ts`. They accept a Drizzle database or transaction (`OperationsExecutor`). **Caller must first authorize the branch.** Use a transaction for a coherent multi-query snapshot. The tRPC preview route already does this.

Saudi dates must be exact Gregorian `YYYY-MM-DD`, years 2000–2099; queries use `[midnight +03:00, next midnight +03:00)` boundaries. An absent opening produces `openingHalala: null` and `expectedHalala: null`, while explicit zero remains zero. Calculations use safe integer halala; aggregate expected/variance columns are BIGINT.

Cash sources are legacy sale payments by `sales.soldAt`, cash purchases by `purchases.purchasedAt` (excluding legacy `paymentMethod: 'other'` trade-in credit), movement collections by `paidAt`, and explicit manual entries. Finalized movement sales are excluded from legacy payment aggregation via `NOT EXISTS deviceMovements.saleId` to prevent double counting. A legacy returned sale's receipt remains in drawer history until an actual refund entry. Legacy payment `completed` is shown as manual recording, never provider settlement.

`CashPreviewResult` includes live calculated totals, a stable source fingerprint, immutable `latestClosing`/`closings`, saved counted/variance values, `needsReview`, source counts and entry rows. If a closed day's live sources change, the saved counted/variance remain historical while `needsReview` flags the mismatch. Reopening requires a reason and writes an audit event; subsequent closing appends a new revision. No code updates or deletes a `cashClosings` row.

Movement/cash list pages cap at 200 rows with explicit offsets and exact totals. Daily source queries and per-page payment evidence have an explicit 10,000-row cap and fail with `PRECONDITION_FAILED` rather than silently returning incomplete totals; closing history has an explicit 1,000-snapshot cap. Cash list periods are at most 366 days.

## Isolated validation

Run with the database URL removed:

```sh
env -u DATABASE_URL pnpm exec vitest run server/operations.domain.test.ts server/operations.router.test.ts
env -u DATABASE_URL pnpm check
```

Router tests completely mock `getDb` and use an in-memory fixture with rollback and generated-SQL predicate evaluation. No real database tests are included. Full-project typechecking may depend on the parent mounting the new routers and finishing concurrent frontend/reporting files.
