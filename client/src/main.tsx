import { trpc } from "@/lib/trpc";
import { principalHeaders } from "@/lib/principal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function notifySessionError(error: unknown) {
  if (!(error instanceof TRPCClientError)) return;
  if (error.data?.code === "UNAUTHORIZED" || error.data?.code === "FORBIDDEN" || error.data?.code === "CONFLICT") {
    window.dispatchEvent(new CustomEvent("atpos-session-check"));
  }
}
queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") notifySessionError(event.query.state.error);
});
queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") notifySessionError(event.mutation.state.error);
});
const trpcClient = trpc.createClient({
  links: [httpBatchLink({
    url: "/api/trpc",
    transformer: superjson,
    headers: () => ({ "X-ATPOS-Request": "1", ...principalHeaders() }),
    fetch(input, init) { return globalThis.fetch(input, { ...(init ?? {}), credentials: "include" }); },
  })],
});
createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}><App /></QueryClientProvider>
  </trpc.Provider>
);
