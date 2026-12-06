import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    guard: vi.fn(),
    canViewPrices: vi.fn(),
    approvePr: vi.fn(),
    rejectPr: vi.fn(),
    approveLeave: vi.fn(),
    rejectLeave: vi.fn(),
    purchaseFindMany: vi.fn(),
    leaveFindMany: vi.fn(),
    revalidatePath: vi.fn(),
}));

vi.mock('@/lib/core/tenant', () => ({ withTenant: (fn: unknown) => fn }));
vi.mock('@/lib/mobile/mobile-portal-access', () => ({
    requireMobilePortalAccess: mocks.guard,
}));
vi.mock('@/actions/admin/permissions', () => ({
    canViewPrices: mocks.canViewPrices,
}));
vi.mock('@/actions/purchasing/purchasing', () => ({
    approvePurchaseRequest: mocks.approvePr,
    rejectPurchaseRequest: mocks.rejectPr,
}));
vi.mock('@/actions/hrd/disciplinary-leave', () => ({
    approveLeaveRequest: mocks.approveLeave,
    rejectLeaveRequest: mocks.rejectLeave,
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: {
        purchaseRequest: { findMany: mocks.purchaseFindMany },
        leaveRequest: { findMany: mocks.leaveFindMany },
    },
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

import { AuthorizationError } from '@/lib/errors/errors';
import {
    decideAdminApproval,
    getAdminApprovalQueue,
} from '../mobile-admin-approvals';

const CAPABILITY = 'feature:mobile-admin-approvals';
const dec = (value: number) => ({ toNumber: () => value });

function purchaseRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'pr-1',
        requestNumber: 'PR-0001',
        priority: 'NORMAL',
        createdAt: new Date('2026-12-01T01:00:00Z'),
        items: [
            {
                quantity: dec(2),
                productVariant: {
                    buyPrice: dec(1500.5),
                    primaryUnit: 'KG',
                    product: { name: 'Kertas A4' },
                },
            },
        ],
        ...overrides,
    };
}

function leaveRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'leave-1',
        type: 'ANNUAL',
        startDate: new Date('2026-12-10T00:00:00Z'),
        endDate: new Date('2026-12-12T00:00:00Z'),
        createdAt: new Date('2026-12-02T01:00:00Z'),
        employee: { name: 'Sari' },
        ...overrides,
    };
}

describe('mobile admin approval queue', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.guard.mockResolvedValue({ activeModules: ['PURCHASING', 'HRD'] });
        mocks.canViewPrices.mockResolvedValue({ success: true, data: true });
        mocks.purchaseFindMany.mockResolvedValue([]);
        mocks.leaveFindMany.mockResolvedValue([]);
    });

    it('returns a failure without reading data when the capability is denied', async () => {
        mocks.guard.mockRejectedValue(
            new AuthorizationError('Portal mobile tidak tersedia untuk akun ini.'),
        );

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({ success: false });
        expect(mocks.purchaseFindMany).not.toHaveBeenCalled();
        expect(mocks.leaveFindMany).not.toHaveBeenCalled();
    });

    it('requires the explicit mobile approval capability', async () => {
        await getAdminApprovalQueue();
        expect(mocks.guard).toHaveBeenCalledWith('admin', CAPABILITY);
    });

    it('hides PR amounts when the user cannot view prices', async () => {
        mocks.canViewPrices.mockResolvedValue({ success: true, data: false });
        mocks.purchaseFindMany.mockResolvedValue([purchaseRow()]);

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({
            success: true,
            data: { items: [{ kind: 'PR', amount: null }] },
        });
    });

    it('estimates PR amount as quantity times buy price when prices are visible', async () => {
        mocks.purchaseFindMany.mockResolvedValue([
            purchaseRow({
                items: [
                    purchaseRow().items[0],
                    {
                        quantity: dec(3),
                        productVariant: {
                            buyPrice: dec(1000),
                            primaryUnit: 'PCS',
                            product: { name: 'Map' },
                        },
                    },
                ],
            }),
        ]);

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({
            success: true,
            data: { items: [{ amount: 6001, subtitle: 'Kertas A4 2 KG +1 item lain' }] },
        });
    });

    it('returns a null PR amount when any item has no buy price', async () => {
        mocks.purchaseFindMany.mockResolvedValue([
            purchaseRow({
                items: [
                    {
                        quantity: dec(1),
                        productVariant: {
                            buyPrice: null,
                            primaryUnit: 'KG',
                            product: { name: 'Lem' },
                        },
                    },
                ],
            }),
        ]);

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({
            success: true,
            data: { items: [{ amount: null }] },
        });
    });

    it('reads only the modules that are active for the tenant', async () => {
        mocks.guard.mockResolvedValue({ activeModules: ['HRD'] });

        await getAdminApprovalQueue();

        expect(mocks.purchaseFindMany).not.toHaveBeenCalled();
        expect(mocks.leaveFindMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { status: 'PENDING' }, take: 20 }),
        );
    });

    it('merges PR and leave items oldest first and marks only URGENT PRs', async () => {
        mocks.purchaseFindMany.mockResolvedValue([
            purchaseRow({
                id: 'pr-new',
                priority: 'URGENT',
                createdAt: new Date('2026-12-05T01:00:00Z'),
            }),
        ]);
        mocks.leaveFindMany.mockResolvedValue([leaveRow()]);

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({
            success: true,
            data: {
                items: [
                    { kind: 'LEAVE', id: 'leave-1', title: 'Sari', urgent: false, amount: null },
                    { kind: 'PR', id: 'pr-new', title: 'PR-0001', urgent: true },
                ],
            },
        });
    });

    it('describes a purchase request without items and a one-day leave without a range', async () => {
        mocks.purchaseFindMany.mockResolvedValue([purchaseRow({ items: [] })]);
        mocks.leaveFindMany.mockResolvedValue([
            leaveRow({ endDate: new Date('2026-12-10T00:00:00Z') }),
        ]);

        const result = await getAdminApprovalQueue();

        expect(result).toMatchObject({
            success: true,
            data: {
                items: [
                    { kind: 'PR', subtitle: 'Belum ada item', amount: null },
                    { kind: 'LEAVE', subtitle: expect.stringMatching(/^Cuti tahunan · 10 \S+$/) },
                ],
            },
        });
    });

    it('describes leave type and date range in Indonesian', async () => {
        mocks.leaveFindMany.mockResolvedValue([leaveRow()]);

        const result = await getAdminApprovalQueue();

        expect(result.success && result.data.items[0].subtitle).toMatch(
            /^Cuti tahunan · 10 .+ – 12 .+$/,
        );
    });
});

describe('mobile admin approval decision', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.guard.mockResolvedValue({ activeModules: ['PURCHASING', 'HRD'] });
        mocks.approvePr.mockResolvedValue({ success: true, data: null });
        mocks.rejectPr.mockResolvedValue({ success: true, data: null });
        mocks.approveLeave.mockResolvedValue({ success: true, data: null });
        mocks.rejectLeave.mockResolvedValue({ success: true, data: null });
    });

    it('does not delegate when the capability is denied', async () => {
        mocks.guard.mockRejectedValue(
            new AuthorizationError('Portal mobile tidak tersedia untuk akun ini.'),
        );

        const result = await decideAdminApproval({
            kind: 'PR',
            id: 'pr-1',
            decision: 'APPROVE',
        });

        expect(result).toMatchObject({ success: false });
        expect(mocks.approvePr).not.toHaveBeenCalled();
    });

    it.each([
        ['missing reason on PR reject', { kind: 'PR', id: 'pr-1', decision: 'REJECT' }, 'Alasan penolakan PR wajib diisi.'],
        ['whitespace-only reason on PR reject', { kind: 'PR', id: 'pr-1', decision: 'REJECT', reason: '   ' }, 'Alasan penolakan PR wajib diisi.'],
        ['unknown kind', { kind: 'PO', id: 'po-1', decision: 'APPROVE' }, 'Input persetujuan tidak valid.'],
        ['reason longer than 300 characters', { kind: 'LEAVE', id: 'leave-1', decision: 'REJECT', reason: 'x'.repeat(301) }, 'Alasan maksimal 300 karakter.'],
    ])('rejects invalid input: %s', async (_label, input, message) => {
        const result = await decideAdminApproval(input);

        expect(result).toEqual({ success: false, error: message, code: 'VALIDATION_ERROR' });
        expect(mocks.approvePr).not.toHaveBeenCalled();
        expect(mocks.rejectPr).not.toHaveBeenCalled();
        expect(mocks.rejectLeave).not.toHaveBeenCalled();
    });

    it('delegates PR approval to the desktop action and revalidates the admin home', async () => {
        const result = await decideAdminApproval({
            kind: 'PR',
            id: 'pr-1',
            decision: 'APPROVE',
        });

        expect(mocks.approvePr).toHaveBeenCalledWith('pr-1');
        expect(result).toEqual({ success: true, data: null });
        expect(mocks.revalidatePath).toHaveBeenCalledWith('/mobile/admin');
    });

    it('delegates PR rejection with the trimmed reason', async () => {
        await decideAdminApproval({
            kind: 'PR',
            id: 'pr-1',
            decision: 'REJECT',
            reason: '  Stok masih cukup  ',
        });

        expect(mocks.rejectPr).toHaveBeenCalledWith('pr-1', 'Stok masih cukup');
    });

    it('delegates leave approval and leave rejection with an optional reason', async () => {
        await decideAdminApproval({ kind: 'LEAVE', id: 'leave-1', decision: 'APPROVE' });
        await decideAdminApproval({ kind: 'LEAVE', id: 'leave-2', decision: 'REJECT' });
        await decideAdminApproval({
            kind: 'LEAVE',
            id: 'leave-3',
            decision: 'REJECT',
            reason: 'Ditunda',
        });

        expect(mocks.approveLeave).toHaveBeenCalledWith('leave-1');
        expect(mocks.rejectLeave).toHaveBeenNthCalledWith(1, 'leave-2', undefined);
        expect(mocks.rejectLeave).toHaveBeenNthCalledWith(2, 'leave-3', 'Ditunda');
    });

    it.each([
        ['PR', { kind: 'PR', id: 'pr-1', decision: 'APPROVE' }, 'STALE_STATUS'],
        ['PR', { kind: 'PR', id: 'pr-1', decision: 'APPROVE' }, 'INVALID_PURCHASE_REQUEST_STATUS'],
        ['PR', { kind: 'PR', id: 'pr-1', decision: 'APPROVE' }, 'NOT_FOUND'],
    ])('maps %s stale code %s to STALE', async (_kind, input, code) => {
        mocks.approvePr.mockResolvedValue({ success: false, error: 'raw', code });

        const result = await decideAdminApproval(input);

        expect(result).toEqual({
            success: false,
            error: 'Sudah diproses di tempat lain',
            code: 'STALE',
        });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it('maps the leave already-processed message to STALE', async () => {
        mocks.approveLeave.mockResolvedValue({
            success: false,
            error: 'Pengajuan sudah diproses',
            code: 'BUSINESS_RULE_VIOLATION',
        });

        const result = await decideAdminApproval({ kind: 'LEAVE', id: 'leave-1', decision: 'APPROVE' });

        expect(result).toMatchObject({ success: false, code: 'STALE' });
    });

    it('passes other desktop failures through unchanged', async () => {
        mocks.approveLeave.mockResolvedValue({
            success: false,
            error: 'Pengajuan melewati batas hari',
            code: 'BUSINESS_RULE_VIOLATION',
        });
        mocks.rejectPr.mockResolvedValue({
            success: false,
            error: 'Unauthorized',
            code: 'BUSINESS_RULE_VIOLATION',
        });

        const leave = await decideAdminApproval({ kind: 'LEAVE', id: 'leave-1', decision: 'APPROVE' });
        const purchase = await decideAdminApproval({
            kind: 'PR',
            id: 'pr-1',
            decision: 'REJECT',
            reason: 'Harga perlu dicek',
        });

        expect(leave).toEqual({
            success: false,
            error: 'Pengajuan melewati batas hari',
            code: 'BUSINESS_RULE_VIOLATION',
        });
        expect(purchase).toMatchObject({ success: false, code: 'BUSINESS_RULE_VIOLATION' });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });
});
