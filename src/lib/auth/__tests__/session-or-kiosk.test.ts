import { beforeEach, expect, it, vi } from 'vitest';
import { getKioskOperatorSession } from '@/lib/auth/kiosk-operator-session';
import { requireAuth } from '@/lib/tools/auth-checks';
import { requireAuthOrKioskOperator } from '../session-or-kiosk';

vi.mock('@/lib/auth/kiosk-operator-session', () => ({ getKioskOperatorSession: vi.fn() }));
vi.mock('@/lib/tools/auth-checks', () => ({ requireAuth: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

it('menerima sesi PIN operator kiosk tanpa login pengguna', async () => {
    vi.mocked(getKioskOperatorSession).mockResolvedValue({ employeeId: 'op' } as never);
    await requireAuthOrKioskOperator();
    expect(requireAuth).not.toHaveBeenCalled();
});

it('mewajibkan login bila tidak ada sesi kiosk', async () => {
    vi.mocked(getKioskOperatorSession).mockResolvedValue(null as never);
    vi.mocked(requireAuth).mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(requireAuthOrKioskOperator()).rejects.toThrow('NEXT_REDIRECT');
});
