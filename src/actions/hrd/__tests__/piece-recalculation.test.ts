import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/tools/auth-checks';
import { logActivity } from '@/lib/tools/audit';
import {
    fakePieceDb,
    RANGE,
    standardExecutions,
} from '@/services/hrd/__tests__/piece-recalculation-fixtures';
import {
    applyPieceRecalculationAction,
    previewPieceRecalculationAction,
} from '../piece-recalculation';

const mocks = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/core/prisma', () => ({
    get prisma() {
        return mocks.db;
    },
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/tools/audit', () => ({ logActivity: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const DENIED_ROLES = ['FINANCE', 'SALES', 'PRODUCTION', 'WAREHOUSE', 'EMPLOYEE'];
const SUMMARY = { changedCount: 2, totalBefore: 280000, totalAfter: 340000 };

const signIn = (role: string) =>
    vi.mocked(requireAuth).mockResolvedValue({
        user: { id: 'user-1', role },
    } as never);

let fake: ReturnType<typeof fakePieceDb>;

beforeEach(() => {
    vi.clearAllMocks();
    fake = fakePieceDb(standardExecutions());
    mocks.db = fake.db;
});

describe('aksi hitung ulang borongan: akses', () => {
    it.each(DENIED_ROLES)('menolak pratinjau dan terapkan untuk %s', async (role) => {
        signIn(role);

        const previewed = await previewPieceRecalculationAction(RANGE);
        const applied = await applyPieceRecalculationAction({
            ...RANGE,
            expected: SUMMARY,
        });

        expect(previewed.success).toBe(false);
        expect(applied.success).toBe(false);
        expect(fake.db.productionExecution.findMany).not.toHaveBeenCalled();
        expect(fake.db.$transaction).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it.each(['ADMIN', 'HRD'])('mengizinkan %s', async (role) => {
        signIn(role);

        const previewed = await previewPieceRecalculationAction(RANGE);

        expect(previewed).toMatchObject({
            success: true,
            data: { totalBefore: 280000, totalAfter: 340000 },
        });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe('aksi hitung ulang borongan: validasi dan audit', () => {
    beforeEach(() => signIn('HRD'));

    it('menolak rentang tidak sah dengan pesan yang bisa ditampilkan', async () => {
        const res = await previewPieceRecalculationAction({
            from: '2026-12-24',
            to: '2026-12-18',
        });

        expect(res).toMatchObject({
            success: false,
            error: 'Tanggal sampai tidak boleh sebelum tanggal dari',
        });
    });

    it('menerapkan, mencatat audit atas nama pengguna, dan menyegarkan halaman gaji', async () => {
        const res = await applyPieceRecalculationAction({
            ...RANGE,
            expected: SUMMARY,
        });

        expect(res).toEqual({ success: true, data: SUMMARY });
        expect(logActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-1',
                action: 'PIECE_EARNINGS_RECALCULATED',
            }),
        );
        expect(vi.mocked(revalidatePath).mock.calls).toEqual(
            expect.arrayContaining([
                ['/hrd/payroll'],
                ['/hrd/payroll/slips'],
                ['/dashboard/employees/[id]', 'page'],
                ['/dashboard/employees/[id]/payroll', 'page'],
            ]),
        );
    });

    it('tidak menyegarkan halaman bila ringkasan basi', async () => {
        const res = await applyPieceRecalculationAction({
            ...RANGE,
            expected: { ...SUMMARY, totalAfter: 1 },
        });

        expect(res.success).toBe(false);
        expect(revalidatePath).not.toHaveBeenCalled();
        expect(logActivity).not.toHaveBeenCalled();
    });
});
