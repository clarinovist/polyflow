import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { FaceReading } from '@/lib/face/browser/face-engine';
import { logger } from '@/lib/config/logger';

const mocks = vi.hoisted(() => ({
    build: vi.fn(),
    record: vi.fn(),
    tenantDb: vi.fn(),
    prefix: vi.fn(),
}));

vi.mock('@/lib/config/logger', () => ({
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/core/prisma', () => ({
    prisma: { __main: true },
    getTenantDbFromContext: mocks.tenantDb,
    getTenantIdFromContext: () => 'ctx-tenant',
}));
vi.mock('@/lib/storage/r2', () => ({ getTenantPrefix: mocks.prefix }));
vi.mock('../server-face-deps', () => ({ defaultFaceServerDeps: {} }));
vi.mock('../server-face-reference-service', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../server-face-reference-service')>()),
    buildEmployeeReferences: mocks.build,
}));
vi.mock('../self-service-face-service', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../self-service-face-service')>()),
    recordSelfServiceFaceCheck: mocks.record,
}));

import {
    captureFaceJobContext,
    isServerFaceJobEnabled,
    runDetached,
    runSelfServiceServerCheck,
    scheduleKioskReferenceBuild,
    scheduleSelfServiceFaceCheck,
} from '../server-face-jobs';
import type { FaceServerDeps } from '../server-face-reference-service';

const ctx = {
    db: { tag: 'tenant-db' } as unknown as PrismaClient,
    tenantKey: 't1',
    tenantPrefix: 'acme',
};
const PHOTO = '/api/images/acme/attendance/e1/in.jpg';
const reading = (faceCount: number): FaceReading => ({
    embedding: [0.6, 0.8],
    quality: 0.9,
    faceCount,
    secondFaceAreaRatio: 0,
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.build.mockResolvedValue({});
    mocks.record.mockResolvedValue({ status: 'MATCH', score: 0.9 });
});

describe('isServerFaceJobEnabled', () => {
    it('is on when the kiosk suggestion flag or the /my flag is true', () => {
        expect(isServerFaceJobEnabled({ 'attendance.faceSuggestEnabled': 'true' })).toBe(true);
        expect(
            isServerFaceJobEnabled({ 'attendance.faceVerifySelfServiceEnabled': 'true' }),
        ).toBe(true);
    });

    it('is off when neither flag is the literal true', () => {
        expect(isServerFaceJobEnabled({})).toBe(false);
        expect(
            isServerFaceJobEnabled({
                'attendance.faceSuggestEnabled': 'false',
                'attendance.faceVerifySelfServiceEnabled': null,
            }),
        ).toBe(false);
    });
});

describe('captureFaceJobContext', () => {
    it('takes the tenant client, key and R2 prefix explicitly', async () => {
        const tenantClient = { tag: 'tenant' };
        mocks.tenantDb.mockReturnValue(tenantClient);
        mocks.prefix.mockResolvedValue('acme');

        const captured = await captureFaceJobContext();

        expect(captured).toEqual({
            db: tenantClient,
            tenantKey: 'ctx-tenant',
            tenantPrefix: 'acme',
        });
    });

    it('falls back to the main client outside a tenant context', async () => {
        mocks.tenantDb.mockReturnValue(undefined);
        mocks.prefix.mockResolvedValue('default');

        const captured = await captureFaceJobContext();

        expect(captured.db).toEqual({ __main: true });
    });
});

describe('runDetached', () => {
  it('returns before the job finishes', async () => {
        let finish: () => void = () => undefined;
        const done = vi.fn();
        const job = () =>
            new Promise<void>((resolve) => {
                finish = () => {
                    done();
                    resolve();
                };
            });

        const result = runDetached('t', job);

        expect(result).toBeUndefined();
        expect(done).not.toHaveBeenCalled();
        finish();
        await flush();
        expect(done).toHaveBeenCalled();
    });

    it('swallows failures and logs only name and code, never the message', async () => {
        const failure = Object.assign(new Error('args: [0.1,0.2,0.3]'), {
            name: 'PrismaClientKnownRequestError',
            code: 'P2002',
        });

        runDetached('t', async () => {
            throw failure;
        });
        await flush();

        const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
        expect(logged).toContain('PrismaClientKnownRequestError');
        expect(logged).toContain('P2002');
        expect(logged).not.toContain('0.1,0.2');
    });

    it('also catches a job that throws synchronously', async () => {
        expect(() =>
            runDetached('t', () => {
                throw new Error('sync');
            }),
        ).not.toThrow();
        await flush();
        expect(logger.error).toHaveBeenCalledTimes(1);
    });
});

describe('scheduleKioskReferenceBuild', () => {
    it('builds the employee references including the new clock-in photo', async () => {
        scheduleKioskReferenceBuild(ctx, { employeeId: 'e1', photoUrl: PHOTO }, {} as FaceServerDeps);
        await flush();

        expect(mocks.build).toHaveBeenCalledWith(
            {},
            expect.objectContaining({
                db: ctx.db,
                tenantKey: 't1',
                tenantPrefix: 'acme',
                employeeId: 'e1',
                includePhotoUrl: PHOTO,
            }),
        );
    });

    it('does not throw when the build fails', async () => {
        mocks.build.mockRejectedValue(new Error('boom'));

        expect(() =>
            scheduleKioskReferenceBuild(ctx, { employeeId: 'e1', photoUrl: null }, {} as FaceServerDeps),
        ).not.toThrow();
        await flush();

        expect(logger.error).toHaveBeenCalledTimes(1);
    });
});

describe('runSelfServiceServerCheck', () => {
    const job = { record: { id: 'rec-1', employeeId: 'e1' }, photoUrl: PHOTO };
    const depsReturning = (result: FaceReading | null | Error): FaceServerDeps => ({
        analyzeSelfie: vi.fn(async () => {
            if (result instanceof Error) throw result;
            return result;
        }),
    });

    it('builds references from older selfies, excluding the current one, before checking', async () => {
        const order: string[] = [];
        mocks.build.mockImplementation(async () => order.push('build'));
        mocks.record.mockImplementation(async () => order.push('record'));

        await runSelfServiceServerCheck(depsReturning(reading(1)), ctx, job);

        expect(order).toEqual(['build', 'record']);
        expect(mocks.build.mock.calls[0][1]).toMatchObject({
            employeeId: 'e1',
            excludePhotoUrl: PHOTO,
            tenantKey: 't1',
        });
    });

    it('maps exactly one face to a reading and writes it with the explicit tenant key', async () => {
        await runSelfServiceServerCheck(depsReturning(reading(1)), ctx, job);

        expect(mocks.record).toHaveBeenCalledWith(ctx.db, {
            tenantKey: 't1',
            record: job.record,
            photoUrl: PHOTO,
            face: { kind: 'reading', embedding: [0.6, 0.8], quality: 0.9 },
        });
    });

    it.each([
        ['no face', null],
        ['more than one face', reading(2)],
    ])('maps %s to NO_FACE input', async (_label, result) => {
        await runSelfServiceServerCheck(depsReturning(result), ctx, job);

        expect(mocks.record.mock.calls[0][1].face).toEqual({ kind: 'noFace' });
    });

    it('maps a load or analysis failure to NOT_CHECKED input', async () => {
        await runSelfServiceServerCheck(
            depsReturning(new Error('NoSuchKey')),
            ctx,
            job,
        );

        expect(mocks.record.mock.calls[0][1].face).toEqual({ kind: 'missing' });
    });

    it('still checks the selfie when building references fails', async () => {
        mocks.build.mockRejectedValue(new Error('boom'));

        await runSelfServiceServerCheck(depsReturning(reading(1)), ctx, job);

        expect(mocks.record).toHaveBeenCalledTimes(1);
    });
});

describe('scheduleSelfServiceFaceCheck', () => {
    it('never throws to the caller even when writing the status fails', async () => {
        mocks.record.mockRejectedValue(new Error('db down'));
        const deps: FaceServerDeps = { analyzeSelfie: async () => reading(1) };

        expect(() =>
            scheduleSelfServiceFaceCheck(
                ctx,
                { record: { id: 'r', employeeId: 'e1' }, photoUrl: PHOTO },
                deps,
            ),
        ).not.toThrow();
        await flush();

        expect(logger.error).toHaveBeenCalledTimes(1);
    });
});
