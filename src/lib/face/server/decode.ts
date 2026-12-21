import sharp from 'sharp';
import { mirrorRgbaHorizontally, type ServerRgbaImage } from './pipeline';

/** Batas piksel masukan (selfie ponsel ~12 MP); lebih dari ini ditolak sharp. */
const MAX_INPUT_PIXELS = 40_000_000;

export interface DecodeOptions {
    /** Balik horizontal dulu (selfie tersimpan dicerminkan; frame live tidak). */
    mirror?: boolean;
}

/**
 * Decode JPEG/PNG/WebP ke RGBA 8-bit resolusi penuh. EXIF orientasi diterapkan
 * lebih dulu (sama dengan createImageBitmap di browser), lalu cermin bila diminta.
 * Melempar bila bukan gambar yang valid.
 */
export async function decodeToRgba(
    buffer: Uint8Array,
    { mirror = false }: DecodeOptions = {},
): Promise<ServerRgbaImage> {
    const { data, info } = await sharp(buffer, {
        limitInputPixels: MAX_INPUT_PIXELS,
    })
        .rotate()
        .toColourspace('srgb')
        .ensureAlpha()
        .raw({ depth: 'uchar' })
        .toBuffer({ resolveWithObject: true });
    if (info.channels !== 4 || !info.width || !info.height) {
        throw new RangeError('Format gambar tidak didukung');
    }
    const image: ServerRgbaImage = {
        data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        width: info.width,
        height: info.height,
    };
    return mirror ? mirrorRgbaHorizontally(image) : image;
}
