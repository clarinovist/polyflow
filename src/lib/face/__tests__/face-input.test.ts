import { describe, it, expect } from 'vitest';
import { FACE_EMBEDDING_DIM } from '../constants';
import { parseKioskFaceInput } from '../face-input';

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
