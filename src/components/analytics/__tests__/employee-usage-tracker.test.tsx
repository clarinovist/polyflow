// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { pathname } = vi.hoisted(() => ({ pathname: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: pathname }));

import { EmployeeUsageTracker } from '../employee-usage-tracker';

describe('EmployeeUsageTracker', () => {
    let sendBeacon: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        sessionStorage.clear();
        sendBeacon = vi.fn().mockReturnValue(true);
        Object.defineProperty(navigator, 'sendBeacon', {
            value: sendBeacon,
            configurable: true,
        });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    async function sentPayload(callIndex = 0) {
        const blob = sendBeacon.mock.calls[callIndex][1] as Blob;
        return JSON.parse(await blob.text());
    }

    it('beacons portal page views to /my/api/track with a stable employee session id', async () => {
        pathname.mockReturnValue('/my/gaji');
        const { rerender } = render(<EmployeeUsageTracker />);
        await waitFor(() => expect(sendBeacon).toHaveBeenCalledTimes(1));
        expect(sendBeacon.mock.calls[0][0]).toBe('/my/api/track');
        const first = await sentPayload(0);
        expect(first.pathname).toBe('/my/gaji');

        pathname.mockReturnValue('/my/absensi');
        rerender(<EmployeeUsageTracker />);
        await waitFor(() => expect(sendBeacon).toHaveBeenCalledTimes(2));
        const second = await sentPayload(1);
        expect(second.sessionId).toBe(first.sessionId);
        expect(sessionStorage.getItem('pf_employee_analytics_session_id')).toBe(first.sessionId);
    });

    it('does not resend the same page on re-render', async () => {
        pathname.mockReturnValue('/my');
        const { rerender } = render(<EmployeeUsageTracker />);
        await waitFor(() => expect(sendBeacon).toHaveBeenCalledTimes(1));
        rerender(<EmployeeUsageTracker />);
        await new Promise((r) => setTimeout(r, 0));
        expect(sendBeacon).toHaveBeenCalledTimes(1);
    });

    it('ignores the login page and non-portal paths', async () => {
        for (const path of ['/my/login', '/sales/orders']) {
            pathname.mockReturnValue(path);
            render(<EmployeeUsageTracker />);
        }
        await new Promise((r) => setTimeout(r, 0));
        expect(sendBeacon).not.toHaveBeenCalled();
    });

    it('falls back to fetch when sendBeacon refuses the payload', async () => {
        sendBeacon.mockReturnValue(false);
        const fetchMock = vi.fn().mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', fetchMock);
        pathname.mockReturnValue('/my/produksi');
        render(<EmployeeUsageTracker />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(fetchMock.mock.calls[0][0]).toBe('/my/api/track');
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', keepalive: true });
    });
});
