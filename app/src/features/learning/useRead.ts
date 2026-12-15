/** Project-scoped reads shared by the learning page and in-chat review. */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Keep document history, current facts and estimates fresh on every opening. */
export function useRead<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: ["learning", path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    enabled,
    staleTime: 0,
  });
}
