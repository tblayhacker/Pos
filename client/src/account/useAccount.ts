import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_STATUS_KEY, accountApi, AccountApiError, type AccountStatus } from "./api";
import { setExpectedPrincipal, subscribeSessionNotices } from "../lib/principal";

const isStatusQuery = (item: { queryKey: readonly unknown[] }) =>
  item.queryKey.length === 2 && item.queryKey[0] === "account" && item.queryKey[1] === "status";

export function useAccount() {
  const client = useQueryClient();
  const [working, setWorking] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const strictCheck = useRef(false);
  const [actionError, setActionError] = useState<Error | null>(null);
  const query = useQuery({
    queryKey: ACCOUNT_STATUS_KEY,
    queryFn: async ({ signal }) => {
      const status = await accountApi.status({ signal });
      const previous = client.getQueryData<AccountStatus>(ACCOUNT_STATUS_KEY);
      if ((previous?.user?.id ?? null) !== (status.user?.id ?? null)) {
        const otherQueries = { predicate: (item: { queryKey: readonly unknown[] }) => !isStatusQuery(item) };
        await client.cancelQueries(otherQueries);
        client.removeQueries(otherQueries);
      }
      // Set the consistency binding BEFORE React exposes this server-verified identity.
      setExpectedPrincipal(status.user?.id ?? null);
      return status;
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  useEffect(() => {
    if (query.isSuccess) { strictCheck.current = false; setRevalidating(false); }
  }, [query.dataUpdatedAt, query.isSuccess]);
  const refresh = useCallback(async () => {
    const result = await query.refetch({ throwOnError: true });
    setActionError(null);
    strictCheck.current = false;
    setRevalidating(false);
    return result;
  }, [query.refetch]);
  const revalidate = useCallback(async (strict = false) => {
    strictCheck.current = strictCheck.current || strict;
    setRevalidating(true);
    if (strict) setExpectedPrincipal(null);
    try { await refresh(); }
    catch (error) {
      setActionError(error instanceof Error ? error : new Error("تعذر التحقق من الحساب"));
      // A known account transition MUST remain covered until the server responds.
      // Ordinary offline focus preserves already-authorized local work until idle lock.
      if (!strictCheck.current && error instanceof AccountApiError && error.status === 0) setRevalidating(false);
    }
  }, [refresh]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (timer) return;
      setRevalidating(true);
      timer = setTimeout(() => { timer = null; void revalidate(true); }, 150);
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") setRevalidating(true);
      else void revalidate();
    };
    const focus = () => { if (document.visibilityState === "visible") void revalidate(); };
    const unsubscribe = subscribeSessionNotices(event => { if (event.kind === "session") { setExpectedPrincipal(null); void revalidate(true); } });
    window.addEventListener("atpos-session-check", check);
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("atpos-session-check", check);
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [revalidate]);
  const lock = useCallback(async () => {
    setWorking(true); setActionError(null);
    try { await accountApi.lock(); return await refresh(); }
    catch (error) { setActionError(error instanceof Error ? error : new Error("تعذر قفل الجلسة")); throw error; }
    finally { setWorking(false); }
  }, [refresh]);
  const logout = useCallback(async () => {
    setWorking(true); setActionError(null);
    try {
      await accountApi.logout();
      setExpectedPrincipal(null);
      await client.cancelQueries();
      client.removeQueries({ predicate: item => !isStatusQuery(item) });
      await client.resetQueries({ queryKey: ACCOUNT_STATUS_KEY, exact: true }, { throwOnError: true, cancelRefetch: true });
    } catch (error) { setActionError(error instanceof Error ? error : new Error("تعذر تسجيل الخروج")); throw error; }
    finally { setWorking(false); }
  }, [client]);
  return {
    user: query.data?.user ?? null, loading: query.isPending || working,
    locked: query.data?.locked ?? false, hasSession: query.data?.hasSession ?? false,
    status: query.data ?? null, error: actionError ?? query.error,
    revalidating, revalidate, refresh, logout, lock,
  };
}
export default useAccount;
