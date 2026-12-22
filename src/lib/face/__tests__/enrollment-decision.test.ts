import { describe, expect, it } from 'vitest';
import {
    FACE_EMBEDDING_DIM,
    FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE,
} from '../constants';
import {
    findBlockReason,
    findOwnMismatchReasons,
    findSimilarOtherReason,
    splitBySource,
} from '../enrollment-decision';

const axis = (index: number) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));
function withCosine(cosine: number): number[] {
    const v = new Array<number>(FACE_EMBEDDING_DIM).fill(0);
    v[0] = cosine;
    v[1] = Math.sqrt(1 - cosine * cosine);
    return v;
}
const hrdRow = (name: string, embedding = axis(0)) => ({
    source: 'HRD_UPLOAD' as const,
    sourcePhotoUrl: `/api/images/acme/hrd-docs/face/e1/${name}.jpg`,
    embedding,
});
const selfieRow = (embedding: number[]) => ({
    source: 'ATTENDANCE' as const,
    sourcePhotoUrl: '/api/images/acme/attendance/e1/a.jpg',
    embedding,
});
const FINGERPRINT = '0123456789abcdef';

describe('findBlockReason', () => {
    it('reports a duplicate of the same file content', () => {
        const rows = [hrdRow(`${FINGERPRINT}-aaaaaaaaaaaa`)];

        expect(findBlockReason(rows, FINGERPRINT)).toBe('DUPLICATE');
    });

    it('reports the limit of HRD photos', () => {
        const rows = Array.from(
            { length: FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE },
            (_, i) => hrdRow(`other${i}-aaaaaaaaaaaa`),
        );

        expect(findBlockReason(rows, FINGERPRINT)).toBe('LIMIT_REACHED');
    });

    it('does not count selfie references toward the limit', () => {
        const rows = Array.from({ length: 10 }, () => selfieRow(axis(0)));

        expect(findBlockReason(rows, FINGERPRINT)).toBeNull();
    });
});

describe('splitBySource', () => {
    it('separates HRD photos from attendance selfies', () => {
        const split = splitBySource([
            hrdRow('h', axis(1)),
            selfieRow(axis(2)),
        ]);

        expect(split).toEqual({ hrd: [axis(1)], selfie: [axis(2)] });
    });
});

describe('findOwnMismatchReasons', () => {
    it('is silent for a brand new employee', () => {
        expect(findOwnMismatchReasons(axis(0), [])).toEqual([]);
    });

    it('flags when fewer than half of the selfie references match', () => {
        const rows = [
            selfieRow(axis(0)),
            selfieRow(axis(5)),
            selfieRow(axis(6)),
        ];

        expect(findOwnMismatchReasons(axis(0), rows)).toEqual([
            { code: 'FEW_SELFIE_MATCHES', matched: 1, total: 3 },
        ]);
    });

    it('accepts exactly half matching', () => {
        const rows = [selfieRow(axis(0)), selfieRow(axis(5))];

        expect(findOwnMismatchReasons(axis(0), rows)).toEqual([]);
    });

    it('flags when there are HRD photos and none matches', () => {
        expect(findOwnMismatchReasons(axis(0), [hrdRow('h', axis(9))])).toEqual(
            [{ code: 'NO_HRD_MATCH' }],
        );
    });
});

describe('findSimilarOtherReason', () => {
    const entry = (employeeId: string, embedding: number[]) => ({
        employeeId,
        name: `Nama ${employeeId}`,
        code: employeeId,
        embedding,
    });

    it('names the other employee who is closer than this one', () => {
        const gallery = [entry('me', withCosine(0.5)), entry('other', axis(0))];

        expect(findSimilarOtherReason(axis(0), 'me', gallery)).toEqual({
            code: 'SIMILAR_OTHER_EMPLOYEE',
            employeeName: 'Nama other',
        });
    });

    it('flags a similar employee when this one has no reference yet', () => {
        expect(
            findSimilarOtherReason(axis(0), 'me', [entry('other', axis(0))]),
        ).toMatchObject({ employeeName: 'Nama other' });
    });

    it('is silent when this employee is at least as close', () => {
        const gallery = [entry('me', axis(0)), entry('other', axis(0))];

        expect(findSimilarOtherReason(axis(0), 'me', gallery)).toBeNull();
    });

    it('is silent when nobody else reaches the threshold', () => {
        expect(
            findSimilarOtherReason(axis(0), 'me', [entry('other', axis(7))]),
        ).toBeNull();
    });
});
