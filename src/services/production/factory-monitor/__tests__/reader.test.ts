import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const loggerError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/config/logger', () => ({ logger: { error: loggerError, info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));
import { ValidationError } from '@/lib/errors/errors';
import { PRODUCTION_ALERT_THRESHOLDS_KEY } from '@/lib/production/alert-thresholds';
import { readFactoryMonitorTrends } from '../reader';

const NOW = new Date('2026-12-05T03:00:00.000Z');
const BOOM = new Error('database down');

const SECTION_KEYS = [
    'output',
    'affal',
    'downtime',
    'queues',
    'realization',
    'onTime',
    'outputPerPresent',
] as const;
type SectionKey = (typeof SECTION_KEYS)[number];

const BOM_KG = {
    category: 'MIXING',
    productVariant: { primaryUnit: 'KG' },
};

const EXECUTION = {
    startTime: new Date('2026-12-02T03:00:00.000Z'),
    quantityProduced: 100,
    scrapQuantity: 0,
    scrapProngkolQty: 5,
    scrapDaunQty: 5,
    productionOrder: { bom: BOM_KG },
};

const DOWNTIME = {
    reason: 'Ganti pisau',
    // 22:00 WIB on 2 Dec until 08:00 WIB on 3 Dec.
    startTime: new Date('2026-12-02T15:00:00.000Z'),
    endTime: new Date('2026-12-03T01:00:00.000Z'),
    machine: { code: 'M1', name: 'Mixer' },
};

const PRESENT = [
    { workDate: new Date('2026-12-02T00:00:00.000Z'), employeeId: 'e1' },
    { workDate: new Date('2026-12-02T00:00:00.000Z'), employeeId: 'e2' },
];

const COMPLETED = [
    {
        plannedQuantity: 100,
        actualQuantity: 110,
        plannedEndDate: new Date('2026-12-03T03:00:00.000Z'),
        actualEndDate: new Date('2026-12-03T03:00:00.000Z'),
        bom: BOM_KG,
    },
    {
        plannedQuantity: 50,
        actualQuantity: null,
        plannedEndDate: null,
        actualEndDate: new Date('2026-12-03T05:00:00.000Z'),
        bom: BOM_KG,
    },
    {
        // Not completed in the range: skipped by the mapping.
        plannedQuantity: 80,
        actualQuantity: 80,
        plannedEndDate: new Date('2026-12-03T03:00:00.000Z'),
        actualEndDate: null,
        bom: BOM_KG,
    },
];

function createFakeDb() {
    return {
        productionExecution: { findMany: vi.fn().mockResolvedValue([EXECUTION]) },
        machineDowntime: { findMany: vi.fn().mockResolvedValue([DOWNTIME]) },
        materialOrder: {
            findMany: vi
                .fn()
                .mockResolvedValue([{ orderDate: new Date('2026-12-03T03:00:00.000Z') }]),
        },
        purchaseRequest: {
            findMany: vi
                .fn()
                .mockResolvedValue([{ requestDate: new Date('2026-12-04T03:00:00.000Z') }]),
        },
        purchaseOrder: {
            findMany: vi
                .fn()
                .mockResolvedValue([{ orderDate: new Date('2026-11-20T03:00:00.000Z') }]),
        },
        productionOrder: { findMany: vi.fn().mockResolvedValue(COMPLETED) },
        attendanceRecord: { findMany: vi.fn().mockResolvedValue(PRESENT) },
        appSetting: { findUnique: vi.fn().mockResolvedValue(null) },
    };
}

type FakeDb = ReturnType<typeof createFakeDb>;

function asDb(fake: FakeDb): PrismaClient {
    return fake as unknown as PrismaClient;
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('readFactoryMonitorTrends happy path', () => {
    it('builds every section for the 7 days that end yesterday in WIB', async () => {
        const result = await readFactoryMonitorTrends(asDb(createFakeDb()), {
            days: 7,
            now: NOW,
        });

        expect(result).toMatchObject({
            generatedAt: NOW.toISOString(),
            from: '2026-11-28',
            to: '2026-12-04',
            output: {
                status: 'AVAILABLE',
                data: [{ process: 'MIXING', unit: 'KG', total: 100 }],
            },
            affal: {
                status: 'AVAILABLE',
                data: {
                    warningPercent: 10,
                    anomalyPercent: 15,
                    processes: [
                        { process: 'MIXING', produced: 100, affal: 10, rate: 9.1, level: 'OK' },
                    ],
                },
            },
            downtime: {
                status: 'AVAILABLE',
                data: {
                    totalMinutes: 600,
                    incidents: 1,
                    topMachines: [{ label: 'M1 - Mixer', minutes: 600, incidents: 1 }],
                },
            },
            queues: {
                status: 'AVAILABLE',
                data: [
                    { key: 'MATERIAL_ORDER', total: 1, oldestDays: 2 },
                    { key: 'PURCHASE_REQUEST', total: 1, oldestDays: 1 },
                    { key: 'PURCHASE_ORDER', total: 1, oldestDays: 15 },
                ],
            },
            realization: {
                status: 'AVAILABLE',
                data: [
                    {
                        process: 'MIXING',
                        unit: 'KG',
                        orders: 2,
                        planned: 150,
                        actual: 110,
                        rate: 73.3,
                        atOrAbove100: 1,
                        between90And100: 0,
                        below90: 1,
                    },
                ],
            },
            onTime: {
                status: 'AVAILABLE',
                data: {
                    completed: 2,
                    measured: 1,
                    onTime: 1,
                    late: 0,
                    withoutPlan: 1,
                    rate: 100,
                    weekly: [
                        { weekStart: '2026-11-23', onTime: 0, late: 0 },
                        { weekStart: '2026-11-30', onTime: 1, late: 0 },
                    ],
                },
            },
            outputPerPresent: {
                status: 'AVAILABLE',
                data: [{ process: 'MIXING', unit: 'KG', average: 50 }],
            },
        });
    });

    it('reads only non-voided executions inside the WIB range', async () => {
        const db = createFakeDb();

        await readFactoryMonitorTrends(asDb(db), { days: 7, now: NOW });

        expect(db.productionExecution.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    status: { not: 'VOIDED' },
                    startTime: {
                        gte: new Date('2026-11-27T17:00:00.000Z'),
                        lte: new Date('2026-12-04T16:59:59.999Z'),
                    },
                },
            }),
        );
    });

    it('reads PRESENT work dates as UTC midnight of the range edges', async () => {
        const db = createFakeDb();

        await readFactoryMonitorTrends(asDb(db), { days: 7, now: NOW });

        expect(db.attendanceRecord.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    workDate: {
                        gte: new Date('2026-11-28T00:00:00.000Z'),
                        lte: new Date('2026-12-04T00:00:00.000Z'),
                    },
                    status: 'PRESENT',
                },
            }),
        );
    });

    it('applies the tenant alert thresholds when they are saved', async () => {
        const db = createFakeDb();
        db.appSetting.findUnique.mockResolvedValue({
            value: JSON.stringify({ scrapWarningPercent: 5, scrapAnomalyPercent: 20 }),
        });

        const result = await readFactoryMonitorTrends(asDb(db), {
            days: 7,
            now: NOW,
        });

        expect(db.appSetting.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { key: PRODUCTION_ALERT_THRESHOLDS_KEY },
            }),
        );
        expect(result.affal).toMatchObject({
            data: {
                warningPercent: 5,
                anomalyPercent: 20,
                processes: [{ rate: 9.1, level: 'WARNING' }],
            },
        });
    });

    it('uses the current time when now is not given', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);

        const result = await readFactoryMonitorTrends(asDb(createFakeDb()), {
            days: 7,
        });

        expect(result.generatedAt).toBe(NOW.toISOString());
    });

    it('rejects a range that is not supported before reading anything', async () => {
        const db = createFakeDb();

        await expect(
            readFactoryMonitorTrends(asDb(db), { days: 14, now: NOW }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(db.productionExecution.findMany).not.toHaveBeenCalled();
    });
});

describe('readFactoryMonitorTrends section isolation', () => {
    const FAILURES: Array<[string, (db: FakeDb) => void, SectionKey[]]> = [
        [
            'productionExecution',
            (db) => db.productionExecution.findMany.mockRejectedValue(BOOM),
            ['output', 'affal', 'outputPerPresent'],
        ],
        [
            'attendanceRecord',
            (db) => db.attendanceRecord.findMany.mockRejectedValue(BOOM),
            ['outputPerPresent'],
        ],
        [
            'appSetting',
            (db) => db.appSetting.findUnique.mockRejectedValue(BOOM),
            ['affal'],
        ],
        [
            'machineDowntime',
            (db) => db.machineDowntime.findMany.mockRejectedValue(BOOM),
            ['downtime'],
        ],
        [
            'productionOrder',
            (db) => db.productionOrder.findMany.mockRejectedValue(BOOM),
            ['realization', 'onTime'],
        ],
        [
            'purchaseOrder (one of the queues)',
            (db) => db.purchaseOrder.findMany.mockRejectedValue(BOOM),
            ['queues'],
        ],
    ];

    it.each(FAILURES)(
        'marks only the sections that read %s as unavailable',
        async (_label, fail, expected) => {
            const db = createFakeDb();
            fail(db);
            loggerError.mockClear();

            const result = await readFactoryMonitorTrends(asDb(db), {
                days: 7,
                now: NOW,
            });

            const unavailable = SECTION_KEYS.filter(
                (key) => result[key].status === 'UNAVAILABLE',
            );
            expect(unavailable).toEqual(expected);
            for (const key of unavailable) {
                expect(result[key]).toEqual({ status: 'UNAVAILABLE', data: null });
            }
            expect(loggerError).toHaveBeenCalledWith(
                'Factory monitor section unavailable',
                expect.objectContaining({ error: BOOM }),
            );
        },
    );
});
