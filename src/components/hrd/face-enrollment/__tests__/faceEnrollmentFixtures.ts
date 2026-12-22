import type { FaceEnrollmentEmployee } from '@/lib/face/enrollment-types';

export function photo(id: string) {
    return {
        id,
        url: `/api/images/t1/hrd-docs/face/e/${id}.jpg`,
        createdAt: new Date('2026-01-01T00:00:00Z'),
    };
}

export function employee(
    overrides: Partial<FaceEnrollmentEmployee> & { id: string; name: string },
): FaceEnrollmentEmployee {
    return {
        code: `EMP-${overrides.id}`,
        selfieReferenceCount: 0,
        hrdPhotos: [],
        ...overrides,
    };
}

export const EMPLOYEES: FaceEnrollmentEmployee[] = [
    employee({ id: 'a', name: 'Contoh Satu' }),
    employee({ id: 'b', name: 'Contoh Dua', selfieReferenceCount: 4 }),
    employee({
        id: 'c',
        name: 'Contoh Tiga',
        selfieReferenceCount: 2,
        hrdPhotos: [photo('p1')],
    }),
];

export function imageFile(name: string) {
    return new File(['x'], name, { type: 'image/jpeg' });
}
