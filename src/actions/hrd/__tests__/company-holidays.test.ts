import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn() }));

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: { employee: { findMany: vi.fn() } },
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({
    requireAuth: mocks.requireAuth,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/hrd/company-holiday-service', () => ({
    CompanyHolidayService: {
        list: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
    },
}));

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/core/prisma';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { CompanyHolidayService } from '@/services/hrd/company-holiday-service';
import {
    createCompanyHoliday,
    deleteCompanyHoliday,
    getCompanyHolidayOverview,
    updateCompanyHoliday,
} from '../company-holidays';

const PATHS = ['/hrd/holidays', '/hrd/payroll', '/hrd/payroll/slips', '/my/gaji'];
const TODAY = toBusinessDateString(new Date());

const input = {
    date: TODAY,
    name: 'Libur',
    isPaid: false,
    employeeIds: ['emp-1'],
};

function asRole(role: string) {
    mocks.requireAuth.mockResolvedValue({
        user: { id: 'user-1', role, roles: [role] },
    });
}

const writes = [
    ['create', () => createCompanyHoliday(input)],
    ['update', () => updateCompanyHoliday('hol-1', input)],
    ['delete', () => deleteCompanyHoliday('hol-1')],
] as const;

beforeEach(() => {
    vi.clearAllMocks();
    asRole('HRD');
    vi.mocked(CompanyHolidayService.list).mockResolvedValue([]);
    vi.mocked(CompanyHolidayService.create).mockResolvedValue({ id: 'hol-new' });
    vi.mocked(CompanyHolidayService.update).mockResolvedValue({ id: 'hol-1' });
    vi.mocked(CompanyHolidayService.remove).mockResolvedValue({ id: 'hol-1' });
    vi.mocked(prisma.employee.findMany).mockResolvedValue([]);
});

describe('getCompanyHolidayOverview', () => {
    it.each(['ADMIN', 'HRD'])('lets %s read and edit', async (role) => {
        asRole(role);

        const res = await getCompanyHolidayOverview();

        expect(res.success && res.data.canEdit).toBe(true);
        expect(res.success && res.data.today).toBe(TODAY);
        expect(prisma.employee.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { status: 'ACTIVE' } }),
        );
    });

    it('lets FINANCE read only, without the employee picker list', async () => {
        asRole('FINANCE');

        const res = await getCompanyHolidayOverview();

        expect(res.success && res.data.canEdit).toBe(false);
        expect(res.success && res.data.employees).toEqual([]);
        expect(prisma.employee.findMany).not.toHaveBeenCalled();
    });

    it('rejects other roles', async () => {
        asRole('SALES');

        const res = await getCompanyHolidayOverview();

        expect(res.success).toBe(false);
        expect(CompanyHolidayService.list).not.toHaveBeenCalled();
    });
});

describe.each(writes)('%s company holiday', (_label, run) => {
    it.each(['ADMIN', 'HRD'])(
        'is allowed for %s and revalidates pay pages',
        async (role) => {
            asRole(role);

            const res = await run();

            expect(res.success).toBe(true);
            expect(vi.mocked(revalidatePath).mock.calls).toEqual(
                PATHS.map((path) => [path]),
            );
        },
    );

    it.each(['FINANCE', 'SALES'])('is rejected for %s', async (role) => {
        asRole(role);

        const res = await run();

        expect(res.success).toBe(false);
        expect(CompanyHolidayService.create).not.toHaveBeenCalled();
        expect(CompanyHolidayService.update).not.toHaveBeenCalled();
        expect(CompanyHolidayService.remove).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe('input validation', () => {
    it('passes the validated input and the acting user to the service', async () => {
        await createCompanyHoliday({ ...input, name: '  Libur  ', extra: 1 });

        expect(CompanyHolidayService.create).toHaveBeenCalledWith(prisma, {
            input,
            userId: 'user-1',
        });
    });

    it('returns the validation message without calling the service', async () => {
        const res = await updateCompanyHoliday('hol-1', {
            ...input,
            employeeIds: [],
        });

        expect(res).toMatchObject({
            success: false,
            error: 'Pilih minimal satu karyawan',
        });
        expect(CompanyHolidayService.update).not.toHaveBeenCalled();
    });

    it('rejects an empty id', async () => {
        const res = await deleteCompanyHoliday('  ');

        expect(res.success).toBe(false);
        expect(CompanyHolidayService.remove).not.toHaveBeenCalled();
    });
});
