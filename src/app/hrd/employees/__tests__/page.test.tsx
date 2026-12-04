import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getMyPermissions: vi.fn() }));

vi.mock('@/actions/admin/permissions', () => ({
    getMyPermissions: mocks.getMyPermissions,
}));
vi.mock('@/components/hrd/employees/EmployeesPageContent', () => ({
    EmployeesPageContent: () => null,
}));

import HrdEmployeesPage from '../page';

async function renderPage(permissions: string[] | 'ALL') {
    mocks.getMyPermissions.mockResolvedValue({ success: true, data: permissions });
    return HrdEmployeesPage({ searchParams: Promise.resolve({ status: 'ACTIVE' }) });
}

describe('HrdEmployeesPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders the directory inside /hrd instead of redirecting', async () => {
        const el = await renderPage(['/hrd']);

        expect(el.props).toMatchObject({
            title: 'Data Karyawan',
            params: { status: 'ACTIVE' },
            retryHref: '/hrd/employees',
        });
    });

    it('hides create/detail for users without the employee master resource', async () => {
        const el = await renderPage(['/hrd']);

        expect(el.props.canManage).toBe(false);
    });

    it.each([[['/hrd', '/dashboard/employees']], ['ALL' as const]])(
        'offers create/detail when the employee master is granted (%s)',
        async (permissions) => {
            const el = await renderPage(permissions);

            expect(el.props.canManage).toBe(true);
        },
    );
});
