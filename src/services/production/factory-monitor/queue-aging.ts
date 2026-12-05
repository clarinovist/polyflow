import type { QueueAging, QueueAgeBucket } from './types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const UP_TO_1_MAX_DAYS = 1;
const DAYS_2_3_MAX_DAYS = 3;
const DAYS_4_7_MAX_DAYS = 7;

const EMPTY_BUCKETS: Readonly<Record<QueueAgeBucket, number>> = {
    UP_TO_1: 0,
    DAYS_2_3: 0,
    DAYS_4_7: 0,
    OVER_7: 0,
};

export interface QueueItemInput {
    since: Date;
}

function ageInWholeDays(since: Date, now: Date): number {
    const days = Math.floor((now.getTime() - since.getTime()) / MS_PER_DAY);
    return Math.max(0, days);
}

function ageBucket(ageDays: number): QueueAgeBucket {
    if (ageDays <= UP_TO_1_MAX_DAYS) return 'UP_TO_1';
    if (ageDays <= DAYS_2_3_MAX_DAYS) return 'DAYS_2_3';
    if (ageDays <= DAYS_4_7_MAX_DAYS) return 'DAYS_4_7';
    return 'OVER_7';
}

/** Waiting items grouped by age in whole days; oldestDays is null when empty. */
export function buildQueueAging(
    key: QueueAging['key'],
    label: string,
    items: readonly QueueItemInput[],
    now: Date,
): QueueAging {
    const ages = items.map((item) => ageInWholeDays(item.since, now));
    return {
        key,
        label,
        total: ages.length,
        buckets: ages.reduce<Record<QueueAgeBucket, number>>((counts, age) => {
            const bucket = ageBucket(age);
            return { ...counts, [bucket]: counts[bucket] + 1 };
        }, EMPTY_BUCKETS),
        oldestDays:
            ages.length > 0
                ? ages.reduce((oldest, age) => Math.max(oldest, age), 0)
                : null,
    };
}
