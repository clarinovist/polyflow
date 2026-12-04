import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBoard: vi.fn(),
    hasAccess: vi.fn(),
    logError: vi.fn(),
}));

vi.mock('@/actions/hrd/dashboard-kpis', () => ({
    getHrdShiftBoard: mocks.getBoard,
}));
vi.mock('@/components/hrd/HrdShiftBoard', () => ({
    HrdShiftBoardComponent: () => null,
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
import { HrdShiftBoardComponent } from '@/components/hrd/HrdShiftBoard';
import { HrdAttendanceOverview } from '@/components/hrd/dashboard/HrdAttendanceOverview';

const board = { workDate: '2026-10-10' };

async function renderedChildren(): Promise<ReactElement[]> {
    const element = await HrdDashboardPage();
    const children = (element.props as { children: unknown[] }).children;
    return children.filter(Boolean) as ReactElement[];
}

async function renderedData() {
    const boardElement = (await renderedChildren()).find(
        (child) => child.type === HrdShiftBoardComponent,
    );
    return (boardElement?.props as { data: unknown }).data;
}

async function hasOverview() {
    return (await renderedChildren()).some((child) => child.type === HrdAttendanceOverview);
}

describe('HrdDashboardPage', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.hasAccess.mockResolvedValue(false);
    });

    it('passes the board data through on success without logging', async () => {
        mocks.getBoard.mockResolvedValue({ success: true, data: board });

        expect(await renderedData()).toBe(board);
        expect(mocks.logError).not.toHaveBeenCalled();
    });

    it('logs a thrown error and renders the honest error state (null data)', async () => {
        const failure = new Error('db down');
        mocks.getBoard.mockRejectedValue(failure);

        expect(await renderedData()).toBeNull();
        expect(mocks.logError).toHaveBeenCalledTimes(1);
        expect(mocks.logError.mock.calls[0][1]).toMatchObject({
            module: 'hrd-dashboard',
            error: failure,
        });
    });

    it('logs a failed action result instead of swallowing it', async () => {
        mocks.getBoard.mockResolvedValue({
            success: false,
            error: 'Unauthorized',
            code: 'AUTHORIZATION_ERROR',
        });

        expect(await renderedData()).toBeNull();
        expect(mocks.logError).toHaveBeenCalledTimes(1);
        expect(mocks.logError.mock.calls[0][1]).toMatchObject({
            module: 'hrd-dashboard',
            code: 'AUTHORIZATION_ERROR',
        });
    });

    it('shows the attendance overview only to HRD/Finance/Admin', async () => {
        mocks.getBoard.mockResolvedValue({ success: true, data: board });

        expect(await hasOverview()).toBe(false);
        mocks.hasAccess.mockResolvedValue(true);
        expect(await hasOverview()).toBe(true);
    });

    it('hides the overview but keeps the board when the access check fails', async () => {
        mocks.getBoard.mockResolvedValue({ success: true, data: board });
        mocks.hasAccess.mockRejectedValue(new Error('auth down'));

        expect(await hasOverview()).toBe(false);
        expect(await renderedData()).toBe(board);
        expect(mocks.logError).toHaveBeenCalled();
    });
});
