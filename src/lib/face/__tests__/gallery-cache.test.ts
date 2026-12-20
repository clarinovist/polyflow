import { describe, it, expect, beforeEach } from 'vitest';
import {
    FACE_GALLERY_CACHE_TTL_MS,
    invalidateCachedGallery,
    readCachedGallery,
    writeCachedGallery,
} from '../gallery-cache';

const entry = (employeeId: string) => ({
    employeeId,
    name: employeeId,
    code: employeeId,
    embedding: [1, 0],
});

describe('gallery cache', () => {
    beforeEach(() => {
        invalidateCachedGallery('t1');
        invalidateCachedGallery('t2');
    });

    it('returns null on a miss', () => {
        expect(readCachedGallery('t1')).toBeNull();
    });

    it('returns the stored gallery until the TTL elapses', () => {
        writeCachedGallery('t1', [entry('a')], 1000);
        expect(readCachedGallery('t1', 1000 + FACE_GALLERY_CACHE_TTL_MS - 1)).toEqual([
            entry('a'),
        ]);
        expect(readCachedGallery('t1', 1000 + FACE_GALLERY_CACHE_TTL_MS)).toBeNull();
    });

    it('keeps tenants isolated', () => {
        writeCachedGallery('t1', [entry('a')]);
        expect(readCachedGallery('t2')).toBeNull();
        writeCachedGallery('t2', [entry('b')]);
        expect(readCachedGallery('t1')).toEqual([entry('a')]);
    });

    it('invalidates only the requested tenant', () => {
        writeCachedGallery('t1', [entry('a')]);
        writeCachedGallery('t2', [entry('b')]);
        invalidateCachedGallery('t1');
        expect(readCachedGallery('t1')).toBeNull();
        expect(readCachedGallery('t2')).toEqual([entry('b')]);
    });
});
