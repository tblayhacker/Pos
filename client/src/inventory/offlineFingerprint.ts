import type { OfflineKind } from "@/lib/offlineQueue";
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)])
    );
  return value;
}
export async function hashQueuedPayload(
  kind: OfflineKind,
  payload: unknown,
  ownerId: number
): Promise<string> {
  const { status: _transport, ...logical } = payload as Record<string, unknown>;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify(canonical({ version: 1, kind, ownerId, payload: logical }))
    )
  );
  return Array.from(new Uint8Array(bytes), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
}
/** IMEI is globally unique. A stable opaque local key serializes addition attempts
 * for one user/device across tabs, even when different branches are selected. */
export async function stockQueueId(imei: string, ownerId: number) {
  const h = await hashQueuedPayload("stockAddition", { imei }, ownerId);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
