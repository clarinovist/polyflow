import { describe, it, expect } from 'vitest';
import { FACE_EMBEDDING_DIM } from '../constants';
import {
    parseKioskFaceDiagnostics,
    parseKioskFaceInput,
} from '../face-input';

const embedding = () =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === 0 ? 1 : 0));

describe('parseKioskFaceInput', () => {
    it('accepts a minimal valid payload and fills telemetry with null', () => {
        const parsed = parseKioskFaceInput({ embedding: embedding(), quality: 0.97 });
        expect(parsed).toEqual({
            ok: true,
            value: {
                embedding: embedding(),
                quality: 0.97,
                suggestedEmployeeId: null,
                suggestedScore: null,
            },
        });
    });

    it('keeps a valid suggestion', () => {
        const parsed = parseKioskFaceInput({
            embedding: embedding(),
            quality: 1,
            suggestedEmployeeId: ' emp-1 ',
            suggestedScore: 0.5,
        });
        expect(parsed.ok && parsed.value.suggestedEmployeeId).toBe('emp-1');
        expect(parsed.ok && parsed.value.suggestedScore).toBe(0.5);
    });

    it.each([
        ['not an object', 'x'],
        ['null', null],
        ['bad embedding', { embedding: [1, 2], quality: 0.9 }],
        ['quality out of range', { embedding: embedding(), quality: 1.5 }],
        ['quality NaN', { embedding: embedding(), quality: Number.NaN }],
        ['quality missing', { embedding: embedding() }],
        [
            'suggested id wrong type',
            { embedding: embedding(), quality: 0.9, suggestedEmployeeId: 5 },
        ],
        [
            'suggested id too long',
            {
                embedding: embedding(),
                quality: 0.9,
                suggestedEmployeeId: 'x'.repeat(101),
            },
        ],
        [
            'suggested score out of range',
            { embedding: embedding(), quality: 0.9, suggestedScore: 3 },
        ],
    ])('rejects %s', (_label, input) => {
        expect(parseKioskFaceInput(input).ok).toBe(false);
    });
});

describe('parseKioskFaceDiagnostics', () => {
    it('keeps a known outcome with an integer duration in range', () => {
        expect(
            parseKioskFaceDiagnostics({ outcome: 'captured', durationMs: 850 }),
        ).toEqual({ outcome: 'captured', durationMs: 850 });
        expect(
            parseKioskFaceDiagnostics({ outcome: 'timeout', durationMs: 0 }),
        ).toEqual({ outcome: 'timeout', durationMs: 0 });
        expect(
            parseKioskFaceDiagnostics({ outcome: 'error', durationMs: 120_000 }),
        ).toEqual({ outcome: 'error', durationMs: 120_000 });
    });

    it('accepts an outcome without duration', () => {
        expect(parseKioskFaceDiagnostics({ outcome: 'no_face' })).toEqual({
            outcome: 'no_face',
        });
    });

    it.each([-1, 120_001, 1.5, Number.NaN, Infinity, '500', null])(
        'drops only the duration when it is %s',
        (durationMs) => {
            expect(
                parseKioskFaceDiagnostics({ outcome: 'captured', durationMs }),
            ).toEqual({ outcome: 'captured' });
        },
    );

    it.each([
        ['unknown outcome', { outcome: 'hacked' }],
        ['missing outcome', { durationMs: 10 }],
        ['outcome of the wrong type', { outcome: 5 }],
        ['a string', 'captured'],
        ['null', null],
        ['undefined', undefined],
    ])('returns null for %s', (_label, input) => {
        expect(parseKioskFaceDiagnostics(input)).toBeNull();
    });

    it('never copies extra fields', () => {
        expect(
            parseKioskFaceDiagnostics({
                outcome: 'captured',
                employeeId: 'emp-1',
                embedding: [1],
            }),
        ).toEqual({ outcome: 'captured' });
    });
});
