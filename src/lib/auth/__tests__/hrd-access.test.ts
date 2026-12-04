import { describe, expect, it, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn() }));

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: mocks.requireAuth }));

import { requireAttendanceOverviewAccess } from '../hrd-access';

function asRole(role: string) {
    mocks.requireAuth.mockResolvedValue({ user: { role, roles: [role] } });
}

describe('requireAttendanceOverviewAccess', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each(['ADMIN', 'FINANCE', 'HRD', 'FACTORY_MANAGER'])('allows %s', async (role) => {
        asRole(role);

        await expect(requireAttendanceOverviewAccess()).resolves.toMatchObject({ user: { role } });
    });

    it.each(['PRODUCTION', 'SALES', 'WAREHOUSE', 'PLANNING', 'PROCUREMENT', 'MARKETING'])(
        'rejects %s',
        async (role) => {
            asRole(role);

            await expect(requireAttendanceOverviewAccess()).rejects.toThrow(/Unauthorized/);
        },
    );
});
