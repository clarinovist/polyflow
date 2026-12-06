import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/core/prisma', () => ({
    prisma: { usageEvent: { create: vi.fn() } },
}));

import { prisma } from '@/lib/core/prisma';
import {
    fromEmployeeUserId,
    isDuplicateEvent,
    isEmployeeUserId,
    isRateLimited,
    recordUsageEvent,
    toEmployeeUserId,
} from '../usage-event-recorder';

describe('usage-event-recorder', () => {
    it('allows 60 events per minute per key and limits the 61st', () => {
        const now = 1_000_000;
        const results = Array.from({ length: 61 }, () => isRateLimited('rl-a', now));
        expect(results.slice(0, 60).every((limited) => !limited)).toBe(true);
        expect(results[60]).toBe(true);
        expect(isRateLimited('rl-b', now)).toBe(false);
    });

    it('resets the rate-limit window after a minute', () => {
        const now = 2_000_000;
        for (let i = 0; i < 61; i++) isRateLimited('rl-reset', now);
        expect(isRateLimited('rl-reset', now)).toBe(true);
        expect(isRateLimited('rl-reset', now + 60_001)).toBe(false);
    });

    it('flags repeats inside the 3s dedup window only', () => {
        const now = 3_000_000;
        expect(isDuplicateEvent('dd-a', now)).toBe(false);
        expect(isDuplicateEvent('dd-a', now + 2_999)).toBe(true);
        expect(isDuplicateEvent('dd-a', now + 3_000)).toBe(false);
        expect(isDuplicateEvent('dd-b', now)).toBe(false);
    });

    it('round-trips employee user ids and keeps plain ids distinct', () => {
        const userId = toEmployeeUserId('cmabc123');
        expect(userId).toBe('emp_cmabc123');
        expect(isEmployeeUserId(userId)).toBe(true);
        expect(fromEmployeeUserId(userId)).toBe('cmabc123');
        expect(isEmployeeUserId('user-1')).toBe(false);
    });

    it('writes the event to the main DB', async () => {
        vi.mocked(prisma.usageEvent.create).mockResolvedValue({ id: 'evt' } as never);
        const data = {
            tenantId: 't',
            userId: 'u',
            featureKey: 'my.home',
            moduleKey: 'my',
            sessionId: 's',
        };
        await recordUsageEvent(data);
        expect(prisma.usageEvent.create).toHaveBeenCalledWith({ data });
    });
});
