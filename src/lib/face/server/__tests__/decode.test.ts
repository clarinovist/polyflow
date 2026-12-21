import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { decodeToRgba } from '../decode';

/** PNG 4x2: kolom 0..3 punya R = 0, 80, 160, 240; G = 10; B = 20. */
async function gradientPng(): Promise<Uint8Array> {
    const raw = Buffer.alloc(4 * 2 * 3);
    for (let y = 0; y < 2; y += 1) {
        for (let x = 0; x < 4; x += 1) {
            raw.set([x * 80, 10, 20], (y * 4 + x) * 3);
        }
    }
    return sharp(raw, { raw: { width: 4, height: 2, channels: 3 } })
        .png()
        .toBuffer();
}

describe('decodeToRgba', () => {
    it('decodes an image to full-resolution RGBA', async () => {
        const image = await decodeToRgba(await gradientPng());

        expect([image.width, image.height]).toEqual([4, 2]);
        expect(Array.from(image.data.slice(0, 4))).toEqual([0, 10, 20, 255]);
        expect(Array.from(image.data.slice(12, 16))).toEqual([240, 10, 20, 255]);
    });

    it('mirrors horizontally when asked', async () => {
        const image = await decodeToRgba(await gradientPng(), { mirror: true });

        expect(Array.from(image.data.slice(0, 4))).toEqual([240, 10, 20, 255]);
        expect(Array.from(image.data.slice(12, 16))).toEqual([0, 10, 20, 255]);
    });

    it('expands greyscale images to RGBA', async () => {
        const grey = await sharp(Buffer.from([100, 200]), {
            raw: { width: 2, height: 1, channels: 1 },
        })
            .png()
            .toBuffer();

        const image = await decodeToRgba(grey);

        expect(Array.from(image.data)).toEqual([100, 100, 100, 255, 200, 200, 200, 255]);
    });

    it('applies the EXIF orientation before analysis', async () => {
        // 8x4: kiri merah, kanan biru; orientasi 6 = putar 90 derajat searah jarum jam.
        const raw = Buffer.alloc(8 * 4 * 3);
        for (let y = 0; y < 4; y += 1) {
            for (let x = 0; x < 8; x += 1) {
                raw.set(x < 4 ? [255, 0, 0] : [0, 0, 255], (y * 8 + x) * 3);
            }
        }
        const jpeg = await sharp(raw, { raw: { width: 8, height: 4, channels: 3 } })
            .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
            .withMetadata({ orientation: 6 })
            .toBuffer();

        const image = await decodeToRgba(jpeg);

        expect([image.width, image.height]).toEqual([4, 8]);
        const top = image.data.slice(0, 4);
        const bottom = image.data.slice((7 * 4) * 4, (7 * 4) * 4 + 4);
        expect(top[0]).toBeGreaterThan(200);
        expect(top[2]).toBeLessThan(60);
        expect(bottom[2]).toBeGreaterThan(200);
        expect(bottom[0]).toBeLessThan(60);
    });

    it('rejects bytes that are not an image', async () => {
        await expect(
            decodeToRgba(Uint8Array.from([1, 2, 3, 4, 5])),
        ).rejects.toThrow();
    });
});
