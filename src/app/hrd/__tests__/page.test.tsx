import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    hasAccess: vi.fn(),
    logError: vi.fn(),
}));

vi.mock('@/components/hrd/dashboard/HrdAttendanceOverview', () => ({
    HrdAttendanceOverview: () => null,
}));
vi.mock('@/lib/auth/hrd-access', () => ({
    hasHrdFinanceAccess: mocks.hasAccess,
}));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: mocks.logError },
}));

import HrdDashboardPage from '../page';
import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';

async function renderedChildren(): Promise<ReactElement[]> {
    const element = await HrdDashboardPage();
    const children = (element.props as { children: unknown[] }).children;
    return children.filter(Boolean) as ReactElement[];
}

async function hasOverview() {
    return (await renderedChildren()).some((child) => child.type === HrdAttendanceOverview);
}

describe('HrdDashboardPage', () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    it('shows only the attendance overview to HRD/Finance/Admin', async () => {
        mocks.hasAccess.mockResolvedValue(true);

        expect(await hasOverview()).toBe(true);
        expect(mocks.logError).not.toHaveBeenCalled();
    });

    it('hides the overview for other roles', async () => {
        mocks.hasAccess.mockResolvedValue(false);

        expect(await hasOverview()).toBe(false);
    });

    it('logs a failed access check and hides the overview', async () => {
        const failure = new Error('auth down');
        mocks.hasAccess.mockRejectedValue(failure);

        expect(await hasOverview()).toBe(false);
        expect(mocks.logError).toHaveBeenCalledTimes(1);
        expect(mocks.logError.mock.calls[0][1]).toMatchObject({
            module: 'hrd-dashboard',
            error: failure,
        });
    });
});
