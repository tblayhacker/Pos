import { trpc } from "@/lib/trpc";
import { readSnapshot, writeSnapshot } from "@/lib/offlineQueue";
import { useEffect, useState } from "react";

export function useBranchInventory(ownerId: number, branchId: number, online: boolean) {
  const query = trpc.inventory.list.useQuery(
    { branchId, status: "available", limit: 200 },
    { enabled: branchId > 0 && online, retry: false, staleTime: 30_000 }
  );
  const [cached, setCached] = useState<NonNullable<typeof query.data>>([]);
  const [cacheLoaded, setCacheLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (branchId <= 0) { setCached([]); setCacheLoaded(true); return; }
    setCacheLoaded(false);
    setCached([]);
    readSnapshot<NonNullable<typeof query.data>>(ownerId, branchId)
      .then(snapshot => { if (!cancelled && snapshot) setCached(snapshot); })
      .catch(() => { if (!cancelled) setCached([]); })
      .finally(() => { if (!cancelled) setCacheLoaded(true); });
    return () => { cancelled = true; };
  }, [ownerId, branchId]);

  useEffect(() => {
    if (!online || branchId <= 0 || !query.data) return;
    setCached(query.data);
    writeSnapshot(ownerId, branchId, query.data).catch(error => console.warn("Could not cache inventory securely", error));
  }, [ownerId, branchId, online, query.data]);

  return {
    devices: online ? (query.data ?? cached) : cached,
    cached: !online && cached.length > 0,
    loading: (query.isLoading && online) || (!cacheLoaded && !online),
    error: query.error,
    refresh: query.refetch,
  };
}
