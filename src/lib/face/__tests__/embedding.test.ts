import { describe, it, expect } from 'vitest';
import { FACE_EMBEDDING_DIM } from '../constants';
import { cosineSimilarity, l2Normalize, validateEmbedding } from '../embedding';

const unitVector = (index = 0) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));

describe('validateEmbedding', () => {
    it('accepts a 128-length unit vector', () => {
        const result = validateEmbedding(unitVector());
        expect(result).toEqual({ ok: true, embedding: unitVector() });
    });

    it('rejects non-arrays', () => {
        expect(validateEmbedding(null).ok).toBe(false);
        expect(validateEmbedding('abc').ok).toBe(false);
        expect(validateEmbedding({ length: 128 }).ok).toBe(false);
    });

    it('rejects wrong lengths', () => {
        expect(validateEmbedding(unitVector().slice(1)).ok).toBe(false);
        expect(validateEmbedding([...unitVector(), 0]).ok).toBe(false);
        expect(validateEmbedding([]).ok).toBe(false);
    });

    it('rejects NaN, Infinity and non-number entries', () => {
        for (const bad of [Number.NaN, Infinity, -Infinity, '1', null]) {
            const vector: unknown[] = unitVector();
            vector[5] = bad;
            expect(validateEmbedding(vector).ok).toBe(false);
        }
    });

    it('rejects vectors that are not normalised', () => {
        const scaled = unitVector().map((v) => v * 2);
        const zero = unitVector().map(() => 0);
        expect(validateEmbedding(scaled)).toEqual({
            ok: false,
            error: 'Embedding wajah tidak ternormalisasi',
        });
        expect(validateEmbedding(zero).ok).toBe(false);
    });

    it('tolerates small float32 serialisation drift', () => {
        const drifted = unitVector().map((v) => v * 1.005);
        expect(validateEmbedding(drifted).ok).toBe(true);
    });
});

describe('l2Normalize', () => {
    it('returns a unit-length copy without mutating the input', () => {
        const input = Float32Array.from([3, 4]);
        const result = l2Normalize(input);
        expect(result).toEqual([0.6, 0.8]);
        expect(Array.from(input)).toEqual([3, 4]);
    });

    it('returns null for the zero vector', () => {
        expect(l2Normalize([0, 0, 0])).toBeNull();
    });
});

describe('cosineSimilarity', () => {
    it('is 1 for identical, 0 for orthogonal and -1 for opposite vectors', () => {
        expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
        expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
        expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
    });

    it('does not assume normalised inputs', () => {
        expect(cosineSimilarity([10, 0], [0.5, 0])).toBeCloseTo(1);
    });

    it('is NaN for mismatched lengths or zero vectors', () => {
        expect(cosineSimilarity([1], [1, 0])).toBeNaN();
        expect(cosineSimilarity([0, 0], [1, 0])).toBeNaN();
    });
});
