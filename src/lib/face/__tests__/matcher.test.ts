import { describe, it, expect } from 'vitest';
import { rankFaceSuggestions, type FaceGalleryEntry } from '../matcher';

/** Unit 2-D vector at the given angle (degrees): cosine between two = cos(delta). */
const at = (degrees: number): number[] => {
    const radians = (degrees * Math.PI) / 180;
    return [Math.cos(radians), Math.sin(radians)];
};

const entry = (
    employeeId: string,
    degrees: number,
): FaceGalleryEntry => ({
    employeeId,
    name: `Nama ${employeeId}`,
    code: `K-${employeeId}`,
    embedding: at(degrees),
});

describe('rankFaceSuggestions', () => {
    it('returns an empty list for an empty gallery', () => {
        expect(rankFaceSuggestions(at(0), [])).toEqual([]);
    });

    it('drops employees below the threshold', () => {
        // cos(80deg) = 0.17 < 0.363
        const result = rankFaceSuggestions(at(0), [entry('a', 80)]);
        expect(result).toEqual([]);
    });

    it('keeps an employee exactly at the threshold', () => {
        const result = rankFaceSuggestions(at(0), [entry('a', 30)], {
            threshold: Math.cos((30 * Math.PI) / 180),
        });
        expect(result.map((r) => r.employeeId)).toEqual(['a']);
    });

    it('orders by score descending and caps at three', () => {
        const gallery = [
            entry('far', 60),
            entry('near', 5),
            entry('mid', 30),
            entry('mid2', 45),
            entry('exact', 0),
        ];
        const result = rankFaceSuggestions(at(0), gallery);
        expect(result.map((r) => r.employeeId)).toEqual([
            'exact',
            'near',
            'mid',
        ]);
        expect(result[0].score).toBeCloseTo(1);
    });

    it('lists an employee once using their best embedding', () => {
        const gallery = [entry('a', 50), entry('a', 10), entry('a', 40)];
        const result = rankFaceSuggestions(at(0), gallery);
        expect(result).toHaveLength(1);
        expect(result[0].score).toBeCloseTo(Math.cos((10 * Math.PI) / 180));
    });

    it('breaks score ties deterministically by employee id', () => {
        const result = rankFaceSuggestions(at(0), [
            entry('b', 20),
            entry('a', 20),
        ]);
        expect(result.map((r) => r.employeeId)).toEqual(['a', 'b']);
    });

    it('never returns the stored embedding', () => {
        const [first] = rankFaceSuggestions(at(0), [entry('a', 0)]);
        expect(Object.keys(first).sort()).toEqual([
            'code',
            'employeeId',
            'name',
            'score',
        ]);
    });

    it('does not mutate the gallery', () => {
        const gallery = [entry('a', 10), entry('b', 0)];
        const snapshot = JSON.stringify(gallery);
        rankFaceSuggestions(at(0), gallery);
        expect(JSON.stringify(gallery)).toBe(snapshot);
    });
});
