let expectedPrincipal: number | null = null;
export function setExpectedPrincipal(userId: number | null) {
  expectedPrincipal = userId && Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}
export function principalHeaders(): Record<string, string> {
  return expectedPrincipal ? { "X-ATPOS-User": String(expectedPrincipal) } : {};
}
export function getExpectedPrincipal() { return expectedPrincipal; }

export type SessionNotice = { kind: "session" | "activity"; source: string; id: string; at: number; userId: number | null };
const source = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const EVENT_KEY = "atpos-session-notice";
const listeners = new Set<(event: SessionNotice) => void>();
let channel: BroadcastChannel | null = null;
let attached = false;
const seen = new Set<string>();
function receive(value: unknown) {
  if (!value || typeof value !== "object") return;
  const event = value as SessionNotice;
  if (!['session', 'activity'].includes(event.kind) || event.source === source || typeof event.id !== "string" || seen.has(event.id) || typeof event.at !== "number" || !Number.isFinite(event.at) || Math.abs(Date.now() - event.at) > 60_000) return;
  if (event.userId !== null && (!Number.isSafeInteger(event.userId) || event.userId <= 0)) return;
  seen.add(event.id);
  if (seen.size > 100) seen.delete(seen.values().next().value!);
  for (const listener of listeners) listener(event);
}
function attach() {
  if (attached || typeof window === "undefined") return;
  attached = true;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("atpos-session");
    channel.onmessage = event => receive(event.data);
  }
  window.addEventListener("storage", event => {
    if (event.key === EVENT_KEY && event.newValue) try { receive(JSON.parse(event.newValue)); } catch { /* No account data is stored in notices. */ }
  });
}
export function notifyOtherTabs(kind: SessionNotice["kind"]) {
  attach();
  const notice: SessionNotice = { kind, source, id: `${source}-${Date.now()}-${Math.random()}`, at: Date.now(), userId: expectedPrincipal };
  channel?.postMessage(notice);
  try { localStorage.setItem(EVENT_KEY, JSON.stringify(notice)); } catch { /* BroadcastChannel remains available where storage is disabled. */ }
}
export function subscribeSessionNotices(listener: (event: SessionNotice) => void) {
  attach(); listeners.add(listener); return () => { listeners.delete(listener); };
}
