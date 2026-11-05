import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Only the IDB API surface is in memory; tests call the real encrypted queue.
 * No browser, network, persistent storage, or application database is involved.
 */
function memoryIndexedDb() {
  const tables = new Map<string, Map<string, unknown>>();
  function request<T>(run: () => T): IDBRequest<T> {
    const result = {} as IDBRequest<T>;
    queueMicrotask(() => {
      try {
        Object.defineProperty(result, "result", { value: run() });
        result.onsuccess?.call(result, {} as Event);
      } catch (error) {
        Object.defineProperty(result, "error", { value: error });
        result.onerror?.call(result, {} as Event);
      }
    });
    return result;
  }
  const db = {
    objectStoreNames: { contains: (name: string) => tables.has(name) },
    createObjectStore: (name: string) => tables.set(name, new Map()),
    transaction: (name: string) => ({
      objectStore: () => {
        const table = tables.get(name)!;
        return {
          get: (id: string) => request(() => structuredClone(table.get(id))),
          getAll: () => request(() => structuredClone([...table.values()])),
          put: (value: { id: string }) =>
            request(() => {
              table.set(value.id, structuredClone(value));
              return value.id;
            }),
          delete: (id: string) =>
            request(() => {
              table.delete(id);
            }),
        };
      },
    }),
    close: () => undefined,
  };
  return {
    open: () => {
      const result = {} as IDBOpenDBRequest;
      queueMicrotask(() => {
        Object.defineProperty(result, "result", { value: db });
        if (!tables.size)
          result.onupgradeneeded?.call(result, {} as IDBVersionChangeEvent);
        result.onsuccess?.call(result, {} as Event);
      });
      return result;
    },
  };
}
const owner = 7;
const payload = {
  transactionId: "queue-fixture-old",
  branchId: 1,
  imei: "352099001234567",
  company: "Fixture",
  model: "Phone",
  costHalala: 180000,
  addedAt: new Date("2026-11-03T09:00:00Z"),
  status: "pending_sync",
};
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("indexedDB", memoryIndexedDb());
});
async function tabs() {
  const first = await import("../client/src/lib/offlineQueue");
  vi.resetModules();
  const second = await import("../client/src/lib/offlineQueue");
  return { first, second };
}
describe("queue reservation acknowledgements", () => {
  it("stale success from a second tab cannot delete a new transaction under the same stock ID", async () => {
    const { first, second } = await tabs();
    const old = await first.enqueue("stockAddition", payload, owner);
    const [stale] = await second.readQueue(owner);
    await first.removeQueued(old.id, owner, old);
    const newer = await first.enqueue(
      "stockAddition",
      { ...payload, transactionId: "queue-fixture-new" },
      owner
    );
    expect(newer.id).toBe(old.id);
    expect(newer.reservation).not.toEqual(old.reservation);
    await second.removeQueued(stale.id, owner, stale);
    const [retained] = await first.readQueue(owner, true);
    expect(retained.payload).toMatchObject({
      transactionId: "queue-fixture-new",
    });
    expect(retained.status).toBe("queued");
    await first.removeQueued(retained.id, owner, retained);
    expect(await first.readQueue(owner, true)).toEqual([]);
  });
  it("stale markConflicted and client conflict error cannot quarantine the replacement", async () => {
    const { first, second } = await tabs();
    const old = await first.enqueue("stockAddition", payload, owner);
    const [stale] = await second.readQueue(owner);
    await first.removeQueued(old.id, owner, old);
    const newer = await first.enqueue(
      "stockAddition",
      { ...payload, transactionId: "queue-fixture-new" },
      owner
    );
    await second.markConflicted(stale.id, owner, stale);
    expect(
      await second.quarantineQueuedConflict(stale, owner, {
        data: { code: "CONFLICT" },
      })
    ).toBe(false);
    expect(await first.getQueueCount(owner)).toBe(1);
    expect(await first.getConflictCount(owner)).toBe(0);
    expect(
      await first.quarantineQueuedConflict(newer, owner, {
        data: { code: "CONFLICT" },
      })
    ).toBe(true);
    expect(await first.getConflictCount(owner)).toBe(1);
    await first.removeQueued(newer.id, owner, newer);
    expect(await first.getConflictCount(owner)).toBe(1);
  });
  it("even the same logical payload re-enqueued in the same millisecond has a new reservation", async () => {
    const { first, second } = await tabs();
    const clock = vi
      .spyOn(Date.prototype, "toISOString")
      .mockReturnValue("2026-11-03T09:00:00.000Z");
    try {
      const old = await first.enqueue("stockAddition", payload, owner);
      await first.removeQueued(old.id, owner, old);
      const newer = await first.enqueue("stockAddition", payload, owner);
      expect(newer.createdAt).toBe(old.createdAt);
      expect(newer.reservation?.requestHash).toBe(old.reservation?.requestHash);
      expect(newer.reservation?.token).not.toBe(old.reservation?.token);
      await second.removeQueued(old.id, owner, old);
      await second.markConflicted(old.id, owner, old);
      expect(await first.getQueueCount(owner)).toBe(1);
      expect(await first.getConflictCount(owner)).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });
  it("idempotent enqueue returns the existing reservation, allowing its exact ACK", async () => {
    const { first, second } = await tabs();
    const original = await first.enqueue("stockAddition", payload, owner);
    const duplicate = await second.enqueue(
      "stockAddition",
      { ...payload, status: "completed" },
      owner
    );
    expect(duplicate.reservation).toEqual(original.reservation);
    await second.removeQueued(duplicate.id, owner, duplicate);
    expect(await first.readQueue(owner)).toEqual([]);
  });
  it("missing reservation, wrong owner, and mismatching request hash are no-ops for stock", async () => {
    const { first } = await tabs();
    const original = await first.enqueue("stockAddition", payload, owner);
    await first.removeQueued(original.id, owner);
    await first.markConflicted(original.id, owner);
    await first.removeQueued(original.id, owner + 1, original);
    await first.markConflicted(original.id, owner, {
      ...original,
      reservation: { ...original.reservation!, requestHash: "mismatch" },
    });
    expect(await first.getQueueCount(owner)).toBe(1);
    expect(await first.getConflictCount(owner)).toBe(0);
  });
  it.each([
    "INTERNAL_SERVER_ERROR",
    "TIMEOUT",
    "SERVICE_UNAVAILABLE",
    undefined,
  ])(
    "client keeps a %s failure retryable and accepts a later success",
    async code => {
      const { first } = await tabs();
      const original = await first.enqueue("stockAddition", payload, owner);
      expect(
        await first.quarantineQueuedConflict(original, owner, {
          data: { code },
        })
      ).toBe(false);
      expect(await first.getQueueCount(owner)).toBe(1);
      expect(await first.getConflictCount(owner)).toBe(0);
      await first.removeQueued(original.id, owner, original);
      expect(await first.readQueue(owner, true)).toEqual([]);
    }
  );
  it.each(["sale", "purchase"] as const)(
    "guards %s replay while preserving legacy two-argument callers",
    async kind => {
      const { first } = await tabs();
      const original = await first.enqueue(kind, payload, owner);
      await first.removeQueued(original.id, owner, {
        ...original,
        reservation: { token: "stale" },
      });
      expect(await first.getQueueCount(owner)).toBe(1);
      await first.removeQueued(original.id, owner, original);
      expect(await first.getQueueCount(owner)).toBe(0);
      const legacy = await first.enqueue(kind, payload, owner);
      await first.markConflicted(legacy.id, owner);
      expect(await first.getConflictCount(owner)).toBe(1);
      const acknowledged = await first.enqueue(kind, payload, owner);
      await first.removeQueued(acknowledged.id, owner);
      expect(await first.getQueueCount(owner)).toBe(0);
      expect(await first.getConflictCount(owner)).toBe(1);
    }
  );
});
