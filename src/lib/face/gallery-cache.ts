import type { FaceGalleryEntry } from './matcher';

/** Umur maksimum galeri di memori; instance lain menyusul paling lambat sebanyak ini. */
export const FACE_GALLERY_CACHE_TTL_MS = 30_000;

interface CachedGallery {
    expiresAt: number;
    gallery: readonly FaceGalleryEntry[];
}

// Singleton global: server action dan modul lain bisa dimuat sebagai bundle
// terpisah, sedangkan invalidasi harus mencapai cache yang sama.
const globalForFaceGallery = globalThis as unknown as {
    __polyflowFaceGalleryCache?: Map<string, CachedGallery>;
};
const cache: Map<string, CachedGallery> =
    globalForFaceGallery.__polyflowFaceGalleryCache ??
    (globalForFaceGallery.__polyflowFaceGalleryCache = new Map());

/** Kunci cache = tenant, supaya galeri satu tenant tidak pernah dipakai tenant lain. */
export function readCachedGallery(
    tenantKey: string,
    now: number = Date.now(),
): readonly FaceGalleryEntry[] | null {
    const hit = cache.get(tenantKey);
    if (!hit) return null;
    if (hit.expiresAt <= now) {
        cache.delete(tenantKey);
        return null;
    }
    return hit.gallery;
}

export function writeCachedGallery(
    tenantKey: string,
    gallery: readonly FaceGalleryEntry[],
    now: number = Date.now(),
): void {
    cache.set(tenantKey, {
        expiresAt: now + FACE_GALLERY_CACHE_TTL_MS,
        gallery,
    });
}

export function invalidateCachedGallery(tenantKey: string): void {
    cache.delete(tenantKey);
}
