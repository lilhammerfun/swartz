/** Read project activity and study-time settings with the shared learning query key. */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Refresh activity on home entry and the estimate on settings entry. */
export function useRead<T>(path: string) {
  return useQuery({
    queryKey: ["learning", path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    staleTime: 0,
  });
}
