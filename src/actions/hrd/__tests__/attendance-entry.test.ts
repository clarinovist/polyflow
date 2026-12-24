import { describe, it, expect, vi, beforeEach } from 'vitest';
import { revalidatePath } from 'next/cache';
import {
    addAttendanceAction,
    getAttendanceEntryOptions,
} from '../attendance-entry';
import { requireAuth } from '@/lib/tools/auth-checks';
import {
    addAttendance,
    listAttendanceEntryOptions,
} from '@/services/hrd/attendance-entry-service';

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({ prisma: {} }));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/services/hrd/attendance-entry-service', () => ({
    addAttendance: vi.fn(),
    listAttendanceEntryOptions: vi.fn(),
}));

const INPUT = { employeeId: 'emp-1' };
const DENIED_ROLES = [
    'FINANCE',
    'FACTORY_MANAGER',
    'SALES',
    'PRODUCTION',
    'WAREHOUSE',
    'PLANNING',
    'PROCUREMENT',
    'MARKETING',
    'EMPLOYEE',
];
const ACCEPTED_USERS = [
    { role: 'HRD' },
    { role: 'ADMIN' },
    { role: 'ADMIN', roles: ['ADMIN', 'HRD'] },
    { role: 'FINANCE', roles: ['FINANCE', 'HRD'] },
];
const calls = [
    { name: 'addAttendanceAction', call: () => addAttendanceAction(INPUT) },
    {
        name: 'getAttendanceEntryOptions',
        call: () => getAttendanceEntryOptions('2026-12-20'),
    },
];

const signIn = (user: object) =>
    vi.mocked(requireAuth).mockResolvedValue({
        user: { id: 'user-1', ...user },
    } as never);

function expectNoDataTouched() {
    expect(addAttendance).not.toHaveBeenCalled();
    expect(listAttendanceEntryOptions).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(addAttendance).mockResolvedValue({
        id: 'rec-1',
        workDate: '2026-12-20',
    });
    vi.mocked(listAttendanceEntryOptions).mockResolvedValue([]);
});

describe.each(calls)('$name — akses ADMIN/HRD', ({ call }) => {
    it.each(DENIED_ROLES)('menolak peran %s', async (role) => {
        signIn({ role, roles: [role] });

        const res = await call();

        expect(res).toMatchObject({
            success: false,
            error: expect.stringContaining('HRD'),
        });
        expectNoDataTouched();
    });

    it.each(ACCEPTED_USERS)('menerima %o', async (user) => {
        signIn(user);

        await expect(call()).resolves.toMatchObject({ success: true });
    });

    it('meneruskan redirect login', async () => {
        vi.mocked(requireAuth).mockRejectedValue(
            Object.assign(new Error('NEXT_REDIRECT'), {
                digest: 'NEXT_REDIRECT;replace;/login;307;',
            }),
        );

        await expect(call()).rejects.toThrow('NEXT_REDIRECT');
        expectNoDataTouched();
    });
});

describe('addAttendanceAction', () => {
    it('meneruskan input dan pengguna, lalu menyegarkan halaman terkait', async () => {
        signIn({ role: 'HRD' });

        const res = await addAttendanceAction(INPUT);

        expect(res).toEqual({
            success: true,
            data: { id: 'rec-1', workDate: '2026-12-20' },
        });
        expect(addAttendance).toHaveBeenCalledWith({}, INPUT, 'user-1');
        expect(
            vi.mocked(revalidatePath).mock.calls.map(([path]) => path),
        ).toEqual([
            '/hrd/attendance',
            '/hrd/payroll',
            '/hrd/payroll/slips',
            '/my',
        ]);
    });
});
