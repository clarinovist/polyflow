import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: {} }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/employee-session', () => ({
    requireEmployeeSession: vi.fn(),
}));
vi.mock('@/services/hrd/overtime-request-service', () => ({
    OvertimeRequestService: { create: vi.fn(), listMine: vi.fn() },
}));

import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { BusinessRuleError } from '@/lib/errors/errors';
import { OvertimeRequestService } from '@/services/hrd/overtime-request-service';
import {
    createMyOvertimeRequest,
    listMyOvertimeRequests,
} from '../overtime';

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireEmployeeSession).mockResolvedValue({
        employeeId: 'emp-1',
    } as never);
});

describe('createMyOvertimeRequest', () => {
    it('always uses the session employee and the self-service source', async () => {
        vi.mocked(OvertimeRequestService.create).mockResolvedValue({
            id: 'ot-1',
        } as never);

        const res = await createMyOvertimeRequest({
            workDate: '2026-11-11',
            hours: 1.5,
            employeeId: 'emp-2',
        } as never);

        expect(res).toEqual({ success: true, data: { id: 'ot-1' } });
        expect(OvertimeRequestService.create).toHaveBeenCalledWith(
            expect.anything(),
            {
                employeeId: 'emp-1',
                input: { workDate: '2026-11-11', hours: 1.5, note: undefined },
                source: 'SELF_SERVICE',
            },
        );
    });

    it('refuses without an employee session', async () => {
        vi.mocked(requireEmployeeSession).mockResolvedValue(null as never);
        const res = await createMyOvertimeRequest({
            workDate: '2026-11-11',
            hours: 1,
        });
        expect(res).toEqual({ success: false, error: 'Unauthorized' });
    });

    it('passes business messages through and hides others', async () => {
        vi.mocked(OvertimeRequestService.create).mockRejectedValueOnce(
            new BusinessRuleError('Sudah ada pengajuan lembur pada tanggal tersebut'),
        );
        const dup = await createMyOvertimeRequest({ workDate: '2026-11-11', hours: 1 });
        expect(dup.error).toContain('Sudah ada pengajuan lembur');

        vi.mocked(OvertimeRequestService.create).mockRejectedValueOnce(new Error('boom'));
        const hidden = await createMyOvertimeRequest({ workDate: '2026-11-11', hours: 1 });
        expect(hidden.error).toBe('Gagal mengirim pengajuan lembur. Silakan coba lagi.');
    });
});

describe('listMyOvertimeRequests', () => {
    it('clamps the limit and reads only the session employee', async () => {
        vi.mocked(OvertimeRequestService.listMine).mockResolvedValue([]);

        await listMyOvertimeRequests(500);

        expect(OvertimeRequestService.listMine).toHaveBeenCalledWith(
            expect.anything(),
            'emp-1',
            20,
        );
    });
});
