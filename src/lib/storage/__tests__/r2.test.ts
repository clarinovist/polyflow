import { describe, it, expect, vi } from 'vitest';

const s3 = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('@aws-sdk/client-s3', () => ({
    S3Client: class {
        send = s3.send;
    },
    DeleteObjectCommand: class {
        input: unknown;
        constructor(input: unknown) {
            this.input = input;
        }
    },
    PutObjectCommand: class {
        input: unknown;
        constructor(input: unknown) {
            this.input = input;
        }
    },
}));

import {
    contentFingerprint,
    buildProductionPhotoKey,
    buildAttendancePhotoKey,
    buildExpenseReceiptKey,
    uploadToR2,
    buildFacePhotoKey,
    deleteFacePhoto,
    isTenantFacePhotoKey,
} from '../r2';

describe('contentFingerprint', () => {
    it('is a short, stable hash of the buffer', () => {
        const a = contentFingerprint(Buffer.from('same-bytes'));
        const b = contentFingerprint(Buffer.from('same-bytes'));
        expect(a).toBe(b);
        expect(a).toMatch(/^[0-9a-f]{16}$/);
    });

    it('differs for different content', () => {
        expect(contentFingerprint(Buffer.from('one'))).not.toBe(
            contentFingerprint(Buffer.from('two')),
        );
    });
});

describe('idempotent object keys', () => {
    it('builds the same production key for a retried upload', () => {
        const buffer = Buffer.from('photo-bytes');
        const first = buildProductionPhotoKey('acme', 'exec-1', 'capture.jpg', contentFingerprint(buffer));
        const retry = buildProductionPhotoKey('acme', 'exec-1', 'capture.jpg', contentFingerprint(buffer));
        expect(retry).toBe(first);
        expect(first).toBe(`acme/production/exec-1/${contentFingerprint(buffer)}.jpg`);
    });

    it('keeps the timestamp form when no fingerprint is supplied', () => {
        const key = buildProductionPhotoKey('acme', 'exec-1', 'capture.jpg');
        expect(key).toMatch(/^acme\/production\/exec-1\/\d+\.jpg$/);
    });

    it('keeps the kind prefix on attendance keys', () => {
        const buffer = Buffer.from('selfie');
        const key = buildAttendancePhotoKey('globex', 'emp-1', 'clock_in', 'selfie.jpg', contentFingerprint(buffer));
        expect(key).toBe(`globex/attendance/emp-1/clock_in-${contentFingerprint(buffer)}.jpg`);
    });

    it('falls back to jpg when the filename has no extension', () => {
        expect(buildAttendancePhotoKey('globex', 'emp-1', 'clock_out', 'selfie', 'abc123')).toBe(
            'globex/attendance/emp-1/clock_out-abc123.jpg',
        );
    });
});

describe('uploadToR2', () => {
    it('returns the app proxy URL for a key', async () => {
        await expect(uploadToR2('acme/production/e/1.jpg', Buffer.from('x'), 'image/jpeg')).resolves.toBe(
            '/api/images/acme/production/e/1.jpg',
        );
    });
});

describe('buildExpenseReceiptKey', () => {
    it('builds a per-user receipt key from a whitelisted extension', () => {
        expect(buildExpenseReceiptKey('acme', 'user-1', 'png')).toMatch(
            /^acme\/expense-receipt\/user-1\/\d+\.png$/,
        );
    });

    it('never trusts an extension outside the whitelist', () => {
        expect(buildExpenseReceiptKey('acme', 'user-1', 'html')).toMatch(/\.jpg$/);
    });
});

describe('face photo keys', () => {
    const FINGERPRINT = '0123456789abcdef';

    it('puts the photo under the guarded hrd-docs/face prefix with a random suffix', () => {
        const a = buildFacePhotoKey('acme', 'emp-1', FINGERPRINT, 'jpg');
        const b = buildFacePhotoKey('acme', 'emp-1', FINGERPRINT, 'jpg');

        expect(a).toMatch(
            /^acme\/hrd-docs\/face\/emp-1\/0123456789abcdef-[a-f0-9]{12}\.jpg$/,
        );
        expect(a).not.toBe(b);
        expect(isTenantFacePhotoKey(a, 'acme')).toBe(true);
    });

    const FILE = `${FINGERPRINT}-aaaaaaaaaaaa.jpg`;

    it.each([
        ['another tenant', `globex/hrd-docs/face/emp-1/${FILE}`],
        ['another category', `acme/hrd-docs/employee/emp-1/${FILE}`],
        ['a selfie', `acme/attendance/emp-1/${FILE}`],
        ['traversal', `acme/hrd-docs/face/../${FILE}`],
        ['traversal deeper', `acme/hrd-docs/face/emp-1/../../${FILE}`],
        ['extra segment', `acme/hrd-docs/face/emp-1/x/${FILE}`],
        ['missing file', 'acme/hrd-docs/face/emp-1'],
        ['unexpected file', 'acme/hrd-docs/face/emp-1/dump.sql.gz'],
        ['empty', ''],
    ])('refuses to delete %s', async (_label, key) => {
        s3.send.mockClear();

        await expect(deleteFacePhoto(key, 'acme')).rejects.toThrow();

        expect(s3.send).not.toHaveBeenCalled();
    });

    it('refuses an empty tenant', () => {
        expect(isTenantFacePhotoKey(`/hrd-docs/face/emp-1/${FILE}`, '')).toBe(
            false,
        );
    });

    it('deletes the object of the owning tenant', async () => {
        s3.send.mockClear();
        const key = `acme/hrd-docs/face/emp-1/${FILE}`;

        await deleteFacePhoto(key, 'acme');

        expect(s3.send).toHaveBeenCalledTimes(1);
        expect(s3.send.mock.calls[0][0].input).toMatchObject({ Key: key });
    });
});
