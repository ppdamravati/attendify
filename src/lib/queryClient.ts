import { QueryClient } from '@tanstack/react-query';
import { invalidateInflightGetRequests } from '../utils/apiClient';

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

/**
 * Cancels any pre-commit in-flight dashboard GETs and marks all cached dashboard
 * and student queries stale so neither active views nor inactive tabs can keep
 * pre-submission attendance counts after a durable mutation.
 */
export function invalidateAttendanceQueries(): void {
  invalidateInflightGetRequests('/api/dashboard');
  void Promise.all([
    attendifyQueryClient.cancelQueries({ queryKey: ['dashboard'] }),
    attendifyQueryClient.cancelQueries({ queryKey: ['student'] }),
  ]).finally(() => {
    void Promise.all([
      attendifyQueryClient.invalidateQueries({ queryKey: ['dashboard'], refetchType: 'all' }),
      attendifyQueryClient.invalidateQueries({ queryKey: ['student'], refetchType: 'all' }),
    ]);
  });
}
