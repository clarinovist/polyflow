import { describe, expect, it } from 'vitest';
import { buildQueueAging } from '../queue-aging';

const NOW = new Date('2026-12-05T03:00:00.000Z');

function since(iso: string) {
    return { since: new Date(iso) };
}

describe('buildQueueAging', () => {
    it('groups waiting items into age buckets in whole days', () => {
        const queue = buildQueueAging(
            'PURCHASE_ORDER',
            'PO menunggu diterima',
            [
                since('2026-12-04T15:00:00.000Z'), // 0 days
                since('2026-12-04T03:00:00.000Z'), // 1 day
                since('2026-12-03T03:00:00.000Z'), // 2 days
                since('2026-12-02T03:00:00.000Z'), // 3 days
                since('2026-12-01T03:00:00.000Z'), // 4 days
                since('2026-11-28T03:00:00.000Z'), // 7 days
                since('2026-11-27T03:00:00.000Z'), // 8 days
            ],
            NOW,
        );

        expect(queue).toEqual({
            key: 'PURCHASE_ORDER',
            label: 'PO menunggu diterima',
            total: 7,
            buckets: { UP_TO_1: 2, DAYS_2_3: 2, DAYS_4_7: 2, OVER_7: 1 },
            oldestDays: 8,
        });
    });

    it('returns zero buckets and a null oldest age for an empty queue', () => {
        expect(buildQueueAging('PURCHASE_REQUEST', 'PR belum jadi PO', [], NOW)).toEqual({
            key: 'PURCHASE_REQUEST',
            label: 'PR belum jadi PO',
            total: 0,
            buckets: { UP_TO_1: 0, DAYS_2_3: 0, DAYS_4_7: 0, OVER_7: 0 },
            oldestDays: null,
        });
    });

    it('never reports a negative age for an item dated after now', () => {
        const queue = buildQueueAging(
            'MATERIAL_ORDER',
            'Permintaan Bahan menunggu persetujuan',
            [since('2026-12-06T03:00:00.000Z')],
            NOW,
        );

        expect(queue.buckets.UP_TO_1).toBe(1);
        expect(queue.oldestDays).toBe(0);
    });
});
