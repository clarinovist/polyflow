import { describe, it, expect } from 'vitest';
import { FACE_EMBEDDING_DIM, FACE_MATCH_THRESHOLD } from '../constants';
import {
    isAcceptedByHrdReferences,
    selectConsistentEmbeddings,
} from '../consistency';

const axis = (index: number) =>
    Array.from({ length: FACE_EMBEDDING_DIM }, (_, i) => (i === index ? 1 : 0));

/** Vektor satuan dengan cosine tepat `cosine` terhadap axis(0). */
function withCosine(cosine: number): number[] {
    const v = new Array<number>(FACE_EMBEDDING_DIM).fill(0);
    v[0] = cosine;
    v[1] = Math.sqrt(1 - cosine * cosine);
    return v;
}

const SAME = () => withCosine(0.9);
const OTHER_PERSON = (index: number) => axis(index + 10);

describe('selectConsistentEmbeddings', () => {
    it('keeps everything when the set has fewer than 3 embeddings', () => {
        expect(selectConsistentEmbeddings([], [axis(0), axis(1)])).toEqual([
            true,
            true,
        ]);
        expect(selectConsistentEmbeddings([axis(0)], [axis(1)])).toEqual([true]);
    });

    it('rejects a lone outlier (selfie titipan) among the same person', () => {
        const incoming = [axis(0), SAME(), SAME(), OTHER_PERSON(0)];

        const result = selectConsistentEmbeddings([], incoming);

        expect(result).toEqual([true, true, true, false]);
    });

    it('counts existing references as the others but never returns them', () => {
        const existing = [axis(0), SAME()];

        const result = selectConsistentEmbeddings(existing, [
            SAME(),
            OTHER_PERSON(1),
        ]);

        expect(result).toEqual([true, false]);
    });

    it('needs 1 agreeing other when the set has 3 embeddings', () => {
        // a ~ b, c lone: a and b agree with each other (1 of 2 others, need 1).
        const result = selectConsistentEmbeddings([], [
            axis(0),
            withCosine(0.5),
            OTHER_PERSON(2),
        ]);

        expect(result).toEqual([true, true, false]);
    });

    it('rounds the requirement up: a set of 4 needs 2 of the 3 others', () => {
        // set of 4 -> others = 3 -> need ceil(1.5) = 2 agreeing.
        const a = axis(0);
        const b = withCosine(0.9); // agrees with a only (and itself group)
        const c = OTHER_PERSON(3);
        const d = OTHER_PERSON(4);

        const result = selectConsistentEmbeddings([], [a, b, c, d]);

        // a and b each agree with just 1 other (< 2); c and d agree with none.
        expect(result).toEqual([false, false, false, false]);
    });

    it('treats a cosine exactly at the threshold as agreeing (inclusive)', () => {
        const edge = withCosine(FACE_MATCH_THRESHOLD);

        const result = selectConsistentEmbeddings([], [axis(0), edge, edge]);

        // edge vs axis(0) is at the threshold; edge vs edge is 1.
        expect(result).toEqual([true, true, true]);
    });

    it('rejects an embedding just below the threshold against everyone', () => {
        const below = withCosine(FACE_MATCH_THRESHOLD - 0.01);

        const result = selectConsistentEmbeddings([], [axis(0), axis(0), below]);

        expect(result).toEqual([true, true, false]);
    });

    it('does not agree with vectors of another length (NaN cosine)', () => {
        const result = selectConsistentEmbeddings([], [axis(0), axis(0), [1, 0]]);

        expect(result).toEqual([true, true, false]);
    });

    it('returns an empty list for no incoming embeddings', () => {
        expect(selectConsistentEmbeddings([axis(0), axis(0), axis(0)], [])).toEqual(
            [],
        );
    });
});

describe('isAcceptedByHrdReferences', () => {
    it('accepts everything when there is no HRD photo (old behaviour applies)', () => {
        expect(isAcceptedByHrdReferences(axis(5), [])).toBe(true);
    });

    it('accepts a selfie that matches at least one HRD photo', () => {
        const hrd = [OTHER_PERSON(1), axis(0)];

        expect(isAcceptedByHrdReferences(withCosine(0.9), hrd)).toBe(true);
    });

    it('rejects a selfie that matches no HRD photo', () => {
        expect(isAcceptedByHrdReferences(OTHER_PERSON(2), [axis(0)])).toBe(
            false,
        );
    });

    it('is inclusive at the threshold', () => {
        const atThreshold = withCosine(FACE_MATCH_THRESHOLD + 1e-9);
        const below = withCosine(FACE_MATCH_THRESHOLD - 0.01);

        expect(isAcceptedByHrdReferences(atThreshold, [axis(0)])).toBe(true);
        expect(isAcceptedByHrdReferences(below, [axis(0)])).toBe(false);
    });

    it('rejects when the HRD vectors cannot be compared', () => {
        expect(isAcceptedByHrdReferences(axis(0), [[1, 2]])).toBe(false);
    });
});
