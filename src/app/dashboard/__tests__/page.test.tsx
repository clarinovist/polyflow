// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));

vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/actions/dashboard/dashboard', () => ({
    getExecutiveStats: vi.fn().mockResolvedValue({ success: true, data: null }),
}));
vi.mock('@/actions/admin/permissions', () => ({
    getMyPermissions: vi.fn().mockResolvedValue({ success: true, data: 'ALL' }),
}));
vi.mock('@/lib/auth/access-policy', () => ({ getTenantActiveModules: () => [] }));
vi.mock('@/lib/dashboard/role-dashboard-config', () => ({
    getDashboardPresentation: () => ({}),
}));
vi.mock('@/lib/auth/hpp-price-simulator-visibility', () => ({
    canSeeHppPriceSimulatorShortcut: () => false,
}));
vi.mock('../DashboardClient', () => ({
    default: () => <div data-testid="dashboard-client" />,
}));
vi.mock('@/components/hrd/dashboard/HrdAttendanceOverview', () => ({
    HrdAttendanceOverview: ({ showRecapLink }: { showRecapLink?: boolean }) => (
        <div data-testid="attendance-overview" data-recap-link={String(showRecapLink)} />
    ),
}));

import DashboardPage from '../page';

async function renderFor(roles: string[]) {
    mocks.auth.mockResolvedValue({ user: { name: 'U', role: roles[0], roles } });
    render(await DashboardPage());
}

describe('DashboardPage attendance overview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows the attendance overview without the HRD link to kepala pabrik', async () => {
        await renderFor(['FACTORY_MANAGER']);

        expect(screen.getByTestId('dashboard-client')).toBeTruthy();
        expect(screen.getByTestId('attendance-overview').getAttribute('data-recap-link')).toBe('false');
    });

    it.each([['PRODUCTION'], ['SALES'], ['WAREHOUSE'], ['ADMIN']])(
        'does not show the attendance overview to %s',
        async (role) => {
            await renderFor([role]);

            expect(screen.getByTestId('dashboard-client')).toBeTruthy();
            expect(screen.queryByTestId('attendance-overview')).toBeNull();
        },
    );
});
