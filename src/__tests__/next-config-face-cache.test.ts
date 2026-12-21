import { describe, it, expect } from 'vitest';
import nextConfig from '../../next.config';

async function rules() {
    return (await nextConfig.headers?.()) ?? [];
}

const cacheControlFor = async (source: string) =>
    (await rules())
        .find((rule) => rule.source === source)
        ?.headers.find((header) => header.key === 'Cache-Control')?.value;

describe('next.config headers untuk aset saran wajah', () => {
    it('menyimpan model wajah 30 hari', async () => {
        expect(await cacheControlFor('/models/face/:path*')).toBe(
            'public, max-age=2592000',
        );
    });

    it('menyimpan runtime ort 7 hari', async () => {
        expect(await cacheControlFor('/ort/:path*')).toBe(
            'public, max-age=604800',
        );
    });

    it('hanya mengatur kedua path itu', async () => {
        expect((await rules()).map((rule) => rule.source).sort()).toEqual([
            '/models/face/:path*',
            '/ort/:path*',
        ]);
    });

    it('tidak memakai immutable (nama berkas tidak ber-hash)', async () => {
        for (const rule of await rules()) {
            for (const header of rule.headers) {
                expect(header.value).not.toContain('immutable');
            }
        }
    });
});
