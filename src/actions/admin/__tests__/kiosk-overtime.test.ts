import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/core/tenant', () => ({
    withTenant: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('@/lib/core/prisma', () => ({ prisma: {} }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/hrd/kiosk-guard', () => ({ checkKioskRateLimit: vi.fn() }));
vi.mock('@/services/hrd/kiosk-overtime-service', () => ({
    KioskOvertimeService: { create: vi.fn() },
}));
vi.mock('../attendance', () => ({
    mapKioskError: vi.fn(async (e: Error) => e.message),
}));

import { revalidatePath } from 'next/cache';
import { BusinessRuleError } from '@/lib/errors/errors';
import { checkKioskRateLimit } from '@/lib/hrd/kiosk-guard';
import { KioskOvertimeService } from '@/services/hrd/kiosk-overtime-service';
import { kioskRequestOvertime } from '../kiosk-overtime';

const input = { workDate: '2026-11-11', hours: 2, note: 'Kejar order' };

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkKioskRateLimit).mockResolvedValue(true);
    vi.mocked(KioskOvertimeService.create).mockResolvedValue({
        id: 'ot-1',
        hours: 2,
    });
});

describe('kioskRequestOvertime', () => {
    it('creates the request and returns only id and hours', async () => {
        const result = await kioskRequestOvertime('EMP-001', '123456', input);

        expect(result).toEqual({ success: true, data: { id: 'ot-1', hours: 2 } });
        expect(KioskOvertimeService.create).toHaveBeenCalledWith(
            expect.anything(),
            { employeeCode: 'EMP-001', pin: '123456', input },
        );
        expect(revalidatePath).toHaveBeenCalledWith('/hrd/overtime');
    });

    it('stops at the shared kiosk rate limit', async () => {
        vi.mocked(checkKioskRateLimit).mockResolvedValue(false);

        const result = await kioskRequestOvertime('EMP-001', '123456', input);

        expect(result.success).toBe(false);
        expect(result.error).toContain('Terlalu banyak percobaan');
        expect(KioskOvertimeService.create).not.toHaveBeenCalled();
    });

    it('shows business errors and hides unexpected ones', async () => {
        vi.mocked(KioskOvertimeService.create).mockRejectedValueOnce(
            new BusinessRuleError('PIN salah'),
        );
        expect(await kioskRequestOvertime('EMP-001', '1', input)).toEqual({
            success: false,
            error: 'PIN salah',
        });

        vi.mocked(KioskOvertimeService.create).mockRejectedValueOnce(
            new Error('db down'),
        );
        const hidden = await kioskRequestOvertime('EMP-001', '1', input);
        expect(hidden.error).toBe(
            'Gagal mengirim pengajuan lembur. Silakan coba lagi.',
        );
    });

    it('rejects a malformed payload before the service', async () => {
        const result = await kioskRequestOvertime('EMP-001', '123456', {
            workDate: '2026-11-11',
            hours: '2',
        } as never);
        expect(result.success).toBe(false);
        expect(KioskOvertimeService.create).not.toHaveBeenCalled();
    });
});
