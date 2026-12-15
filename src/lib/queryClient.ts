import { QueryClient } from '@tanstack/react-query';

export const attendifyQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 25_000, // 25s fresh window -> instant tab switching without redundant API hits
      gcTime: 5 * 60_000, // Keep user-scoped cached pages in memory for 5 minutes
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

/**
 * Security: Immediately clears every cached private academic/attendance/user query
 * when a user signs out, switches accounts, or loses session authorization.
 */
export function clearPrivateQueryCache(): void {
  attendifyQueryClient.clear();
}
