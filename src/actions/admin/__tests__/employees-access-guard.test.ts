import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createEmployee,
    deleteEmployee,
    generateNextEmployeeCode,
    getEmployeeById,
    getEmployees,
    updateEmployee,
} from '../employees';
import { prisma } from '@/lib/core/prisma';
import { requireAuth } from '@/lib/tools/auth-checks';

const state = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/auth', () => ({ auth: vi.fn(async () => state.session) }));
vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/hrd/salary-history', () => ({
    SALARY_FIELDS: ['payType', 'dailyRate', 'monthlySalary'],
    buildSalaryChanges: vi.fn().mockReturnValue(null),
    createSalaryHistory: vi.fn(),
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        employee: {
            findMany: vi.fn(),
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
        },
    },
}));

const PERSONAL_FIELDS = [
    'nik',
    'npwp',
    'birthDate',
    'birthPlace',
    'maritalStatus',
    'address',
    'phone',
    'bankName',
    'bankAccountNo',
    'bankAccountName',
    'emergencyContactName',
    'emergencyContactPhone',
    'emergencyContactRelation',
    'bpjsKesehatanNo',
    'bpjsKetenagakerjaanNo',
];

const RECORD = {
    id: 'emp-1',
    code: 'EMP-001',
    name: 'Karyawan Uji',
    role: 'OPERATOR',
    status: 'ACTIVE',
    gender: 'MALE',
    pinHash: 'hash-rahasia',
    payType: 'DAILY',
    dailyRate: 150000,
    monthlySalary: null,
    ...Object.fromEntries(PERSONAL_FIELDS.map((f) => [f, `uji-${f}`])),
};

function loginAs(role: string) {
    state.session = { user: { id: 'u-1', role, roles: [role] } };
    vi.mocked(requireAuth).mockResolvedValue(state.session as never);
}

function logout() {
    state.session = null;
    vi.mocked(requireAuth).mockRejectedValue(
        Object.assign(new Error('NEXT_REDIRECT'), {
            digest: 'NEXT_REDIRECT;replace;/login;307;',
        }),
    );
}

function expectNoDbAccess() {
    for (const method of Object.values(prisma.employee)) {
        expect(method).not.toHaveBeenCalled();
    }
}

const newEmployee = { name: 'Uji', code: 'EMP-002', role: 'OPERATOR' };

const reads: Array<[string, () => Promise<unknown>]> = [
    ['getEmployees', () => getEmployees()],
    ['getEmployeeById', () => getEmployeeById('emp-1')],
    ['generateNextEmployeeCode', () => generateNextEmployeeCode()],
];

const writes: Array<[string, () => Promise<unknown>]> = [
    ['createEmployee', () => createEmployee(newEmployee)],
    ['updateEmployee', () => updateEmployee('emp-1', { name: 'X' })],
    ['deleteEmployee', () => deleteEmployee('emp-1')],
];

/** Semua nilai balik yang memuat record karyawan. */
const returning: Array<[string, () => Promise<unknown>]> = [
    [
        'getEmployees',
        async () => {
            const res = await getEmployees();
            return res.success ? res.data[0] : res;
        },
    ],
    [
        'getEmployeeById',
        async () => {
            const res = await getEmployeeById('emp-1');
            return res.success ? res.data : res;
        },
    ],
    [
        'createEmployee',
        async () => {
            const res = await createEmployee(newEmployee);
            return res.success ? res.data : res;
        },
    ],
    [
        'updateEmployee',
        async () => {
            const res = await updateEmployee('emp-1', { name: 'X' });
            return res.success ? res.data : res;
        },
    ],
];

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.employee.findMany).mockResolvedValue([RECORD] as never);
    vi.mocked(prisma.employee.findUnique).mockResolvedValue(RECORD as never);
    vi.mocked(prisma.employee.findFirst).mockResolvedValue(RECORD as never);
    vi.mocked(prisma.employee.create).mockResolvedValue(RECORD as never);
    vi.mocked(prisma.employee.update).mockResolvedValue(RECORD as never);
    vi.mocked(prisma.employee.delete).mockResolvedValue(RECORD as never);
});

describe('aksi karyawan — tanpa login', () => {
    it.each([...reads, ...writes])(
        '%s dialihkan ke login tanpa menyentuh DB',
        async (_name, run) => {
            logout();

            await expect(run()).rejects.toThrow('NEXT_REDIRECT');

            expectNoDbAccess();
        },
    );
});

describe('aksi tulis karyawan — peran', () => {
    it.each(writes)('%s menolak peran di luar HRD/Produksi', async (_n, run) => {
        for (const role of ['WAREHOUSE', 'FINANCE', 'SALES', 'PLANNING']) {
            loginAs(role);

            const res = await run();

            expect(res).toMatchObject({
                success: false,
                code: 'AUTHORIZATION_ERROR',
            });
        }
        expectNoDbAccess();
    });

    it.each(writes)('%s meloloskan HRD, Produksi, Admin', async (_n, run) => {
        for (const role of ['HRD', 'PRODUCTION', 'ADMIN']) {
            loginAs(role);

            expect(await run()).toMatchObject({ success: true });
        }
    });
});

describe('sensor data karyawan', () => {
    it.each(returning)(
        '%s tidak pernah mengeluarkan pinHash',
        async (_n, run) => {
            for (const role of ['ADMIN', 'HRD', 'PRODUCTION']) {
                loginAs(role);

                const employee = await run();

                expect(employee).toMatchObject({
                    pinHash: null,
                    hasPin: true,
                });
                expect(JSON.stringify(employee)).not.toContain('hash-rahasia');
            }
        },
    );

    it('hasPin false bila karyawan belum punya PIN', async () => {
        loginAs('HRD');
        vi.mocked(prisma.employee.findUnique).mockResolvedValue({
            ...RECORD,
            pinHash: null,
        } as never);

        const res = await getEmployeeById('emp-1');

        expect(res).toMatchObject({ success: true, data: { hasPin: false } });
    });

    it.each(returning)(
        '%s tetap mengirim data pribadi ke Produksi (dipakai form edit)',
        async (_n, run) => {
            loginAs('PRODUCTION');

            const employee = (await run()) as Record<string, unknown>;

            for (const field of PERSONAL_FIELDS) {
                expect(employee[field]).toBe(`uji-${field}`);
            }
            expect(employee.dailyRate).toBeNull();
        },
    );

    it('HRD dan FINANCE menerima data pribadi dan gaji', async () => {
        for (const role of ['HRD', 'FINANCE']) {
            loginAs(role);

            const res = await getEmployeeById('emp-1');

            expect(res).toMatchObject({
                success: true,
                data: { nik: 'uji-nik', dailyRate: 150000 },
            });
        }
    });

    it('peran lain tidak menerima data pribadi maupun gaji', async () => {
        for (const role of ['WAREHOUSE', 'PLANNING', 'SALES']) {
            loginAs(role);

            const res = await getEmployees();

            expect(res.success).toBe(true);
            if (!res.success) return;
            const employee = res.data[0] as unknown as Record<string, unknown>;
            for (const field of PERSONAL_FIELDS) {
                expect(employee[field]).toBeNull();
            }
            expect(employee.dailyRate).toBeNull();
            expect(employee.name).toBe('Karyawan Uji');
            expect(employee.gender).toBe('MALE');
        }
    });
});

describe('updateEmployee hanya menulis kolom yang diizinkan', () => {
    it('mengabaikan kolom selipan seperti pinHash', async () => {
        vi.clearAllMocks();
        loginAs('PRODUCTION');
        vi.mocked(prisma.employee.findUnique).mockResolvedValue(
            RECORD as never,
        );
        vi.mocked(prisma.employee.update).mockResolvedValue(RECORD as never);

        const result = await updateEmployee('emp-1', {
            name: 'Nama Baru',
            pinHash: 'hash-palsu',
            id: 'emp-lain',
            dailyRate: 999999,
        } as never);

        expect(result.success).toBe(true);
        const { data } = vi.mocked(prisma.employee.update).mock.calls[0][0];
        expect(data).toMatchObject({ name: 'Nama Baru' });
        for (const key of ['pinHash', 'id', 'dailyRate']) {
            expect(data).not.toHaveProperty(key);
        }
    });
});
