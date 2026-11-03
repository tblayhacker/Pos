import { useCallback, useEffect, useRef, useState } from "react";
import { AccountApiError, accountApi, accountErrorMessage } from "./api";
import { getExpectedPrincipal, notifyOtherTabs, subscribeSessionNotices } from "../lib/principal";

export interface UseIdleLockOptions {
  enabled: boolean;
  /** Recheck canonical server activity. False means another tab is still active. */
  onIdleLock?: () => Promise<boolean>;
  /** Must lock on the server, e.g. useAccount().lock. Rejections keep the local cover. */
  onLock: () => Promise<unknown> | void;
  /** Optional replacement for POST /activity; called only after trusted user input. */
  onActivity?: () => Promise<unknown> | void;
}

const IDLE_MS = 5 * 60_000;
const ACTIVITY_MS = 60_000;

/**
 * Mount once ABOVE the domain app. Render LockScreen whenever idleLocked is true,
 * even if /lock fails. Clear via resetIdleLock ONLY after a verified server unlock.
 * No storage/queue deletion, local PIN verification, or polling-driven activity.
 */
export function useIdleLock({
  enabled,
  onLock,
  onActivity,
  onIdleLock,
}: UseIdleLockOptions) {
  const callbacks = useRef({ onLock, onActivity, onIdleLock });
  callbacks.current = { onLock, onActivity, onIdleLock };
  const [idleLocked, setIdleLocked] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const blocked = useRef(false);
  const mounted = useRef(true);
  const wasEnabled = useRef(false);
  const lastActive = useRef(Date.now());
  const lastReported = useRef(0);
  const lastBroadcast = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const beginLock = useCallback(async (manual: boolean) => {
    if (blocked.current) return;
    blocked.current = true;
    clearTimer();
    setIdleLocked(true); // Cover first, never wait for the network to hide domain data.
    setLocking(true);
    setLockError(null);
    try {
      if (!manual && callbacks.current.onIdleLock) {
        const reallyIdle = await callbacks.current.onIdleLock();
        if (!reallyIdle && mounted.current) {
          blocked.current = false;
          lastActive.current = Date.now();
          setIdleLocked(false);
        }
      } else await callbacks.current.onLock();
    } catch (error) {
      if (mounted.current)
        setLockError(
          `تعذر تأكيد القفل على الخادم. تبقى الشاشة محجوبة حتى التحقق عبر الإنترنت. ${accountErrorMessage(error)}`
        );
    } finally {
      if (mounted.current) setLocking(false);
    }
  }, [clearTimer]);
  const lockNow = useCallback(() => beginLock(true), [beginLock]);
  const resetIdleLock = useCallback(() => {
    blocked.current = false;
    lastActive.current = Date.now();
    setIdleLocked(false);
    setLockError(null);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimer();
    };
  }, [clearTimer]);
  useEffect(() => {
    if (!enabled) {
      wasEnabled.current = false;
      clearTimer();
      return;
    }
    if (!wasEnabled.current && !blocked.current)
      lastActive.current = Date.now();
    wasEnabled.current = true;
    const check = () => {
      if (blocked.current) return;
      const remaining = IDLE_MS - (Date.now() - lastActive.current);
      if (remaining <= 0) {
        void beginLock(false);
        return;
      }
      clearTimer();
      timer.current = setTimeout(check, remaining);
    };
    const activity = (event: Event) => {
      if (
        !event.isTrusted ||
        blocked.current ||
        document.visibilityState === "hidden"
      )
        return;
      // An event after a throttled/background timer expires must not bypass the lock.
      if (Date.now() - lastActive.current >= IDLE_MS) {
        void beginLock(false);
        return;
      }
      lastActive.current = Date.now();
      if (Date.now() - lastBroadcast.current >= 15_000) { lastBroadcast.current = Date.now(); notifyOtherTabs("activity"); }
      if (Date.now() - lastReported.current >= ACTIVITY_MS) {
        lastReported.current = Date.now();
        void Promise.resolve()
          .then(() =>
            callbacks.current.onActivity
              ? callbacks.current.onActivity()
              : accountApi.activity()
          )
          .catch((error: unknown) => {
            // Network outages do not end active offline work. The five-minute local
            // deadline still locks and requires online verification to resume.
            if (
              error instanceof AccountApiError &&
              (error.status === 401 || error.status === 403 || error.status === 423 || error.status === 409)
            )
              void lockNow();
          });
      }
      if (!timer.current) check();
    };
    const visibility = () => {
      if (document.visibilityState === "visible") check();
    };
    const unsubscribe = subscribeSessionNotices(event => {
      if (event.kind === "activity" && event.userId === getExpectedPrincipal() && !blocked.current) {
        lastActive.current = Math.max(lastActive.current, event.at);
      }
    });
    const events = [
      "pointerdown",
      "pointermove",
      "mousedown",
      "mousemove",
      "keydown",
      "touchstart",
      "wheel",
    ] as const;
    for (const name of events)
      window.addEventListener(name, activity, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    check();
    return () => {
      clearTimer();
      unsubscribe();
      for (const name of events) window.removeEventListener(name, activity);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    };
  }, [enabled, idleLocked, clearTimer, lockNow, beginLock]);

  return { idleLocked, locking, lockError, lockNow, resetIdleLock };
}

export default useIdleLock;
