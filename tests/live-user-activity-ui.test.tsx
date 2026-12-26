// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiRequestMock, toastMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  toastMock: {
    showToast: vi.fn(),
  },
}));

vi.mock('../src/utils/apiClient', () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  getNativeAccessToken: () => null,
}));

vi.mock('../src/contexts/ToastContext', () => ({
  useToast: () => toastMock,
}));

import { AdminLiveActivityPage, type LiveActivityDashboardPayload } from '../src/pages/admin/AdminLiveActivityPage';

function makePayload(overrides?: Partial<LiveActivityDashboardPayload>): LiveActivityDashboardPayload {
  return {
    ok: true,
    generatedAt: '2026-12-26T10:00:00.000Z',
    onlinePresenceMode: 'estimated',
    onlinePresenceLabel: 'Estimated from authenticated session activity & 10s polling (not persistent WebSockets)',
    pollIntervalSeconds: 10,
    accountCounts: {
      total: 420,
      byRole: { admin: 3, teacher: 20, student: 390, hod: 4, parent: 3 },
      byStatus: { active: 400, inactive: 5, suspended: 3, disabled: 2, pending: 10, rejected: 0 },
    },
    presenceCounts: {
      activeNowEstimated: 24,
      onlineLast5mEstimated: 45,
      onlineLast30mEstimated: 112,
      activeSessionRowsLast30m: 110,
      redisPresenceActiveLast30m: 98,
    },
    onlineUsers: [
      {
        userId: 'stu-1',
        name: 'Parth Deshmukh',
        emailMasked: 'pa***@college.edu',
        role: 'student',
        channel: 'android_native',
        aalLevel: 'aal1',
        deviceLabel: 'OnePlus Android',
        lastActivityAt: '2026-12-26T09:59:30.000Z',
        window: 'now_2m',
      },
    ],
    eventCategoryCounts24h: {
      auth_success: 18,
      auth_logout: 4,
      auth_failure: 2,
    },
    systemSnapshot: {
      redisConnected: true,
      trustedDevicesActive: 14,
      pushDevicesActive: 12,
      pendingRegistrations: 0,
      pendingCorrections: 1,
      pendingLeaves: 2,
      totalEvents24h: 24,
    },
    authMetrics: {
      last1h: { logins: 18, logouts: 4, failedSignIns: 2 },
      last24h: { logins: 310, logouts: 95, failedSignIns: 11 },
    },
    pagination: {
      page: 1,
      pageSize: 25,
      totalItems: 1,
      totalPages: 1,
      truncatedWindow: false,
    },
    events: [
      {
        id: 'evt-1',
        timestamp: '2026-12-26T09:58:00.000Z',
        actorName: 'Parth Deshmukh',
        actorEmailMasked: 'pa***@college.edu',
        role: 'student',
        eventType: 'LOGIN_SUCCESS',
        eventCategory: 'auth_success',
        eventLabel: 'Sign-In Verified',
        outcome: 'success',
        summary: 'Sign-In Verified',
        networkTag: 'iphash:11223344',
        source: 'security_audit',
      },
    ],
    ...overrides,
  };
}

describe('AdminLiveActivityPage (UI Polling & Read-Only Contract)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    apiRequestMock.mockResolvedValue({ ok: true, status: 200, data: makePayload(), error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders counts, estimated labels, read-only UI, and polls every 10s while visible, pausing when hidden', async () => {
    render(<AdminLiveActivityPage />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('Live User Activity')).toBeTruthy();
    expect(screen.getByText('420')).toBeTruthy();
    expect(screen.getByText(/Active: 400/)).toBeTruthy();
    expect(screen.getByText(/Inactive: 5/)).toBeTruthy();
    expect(screen.getByText(/Suspended: 3/)).toBeTruthy();
    expect(screen.getByText(/Disabled: 2/)).toBeTruthy();
    expect(screen.getByText(/Pending: 10/)).toBeTruthy();
    expect(screen.getAllByText(/Estimated/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Recently Online Users')).toBeTruthy();
    expect(screen.getByText('24h Event Breakdown')).toBeTruthy();
    expect(screen.getByText(/Redis: Connected/)).toBeTruthy();
    expect(screen.getByTestId('live-polling-badge').textContent).toContain('Live');
    expect(apiRequestMock).toHaveBeenCalledTimes(1);

    // Must remain strictly read-only (no suspend/delete/impersonate/revoke buttons)
    expect(screen.queryByRole('button', { name: /suspend|delete|impersonate|revoke/i })).toBeNull();

    // Advance 10 seconds while visible -> triggers poll #2
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(2);

    // Hide browser tab -> pauses polling
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(screen.getByTestId('live-polling-badge').textContent).toContain('Paused');
    expect(apiRequestMock).toHaveBeenCalledTimes(2);

    // Manual Refresh still fetches immediately when clicked
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Refresh Now/i }));
      await Promise.resolve();
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(3);

    // Returning tab visible resumes immediately + restarts 10s interval
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(4);
  });
});
