/** Jenis gambar dari isi berkas (magic bytes), bukan dari nama atau MIME klien. */
export type DetectedImageType =
    | 'image/jpeg'
    | 'image/png'
    | 'image/webp'
    | 'image/heic';

const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const HEIC_BRANDS: ReadonlySet<string> = new Set([
    'heic',
    'heix',
    'hevc',
    'hevx',
    'heim',
    'heis',
    'heif',
    'mif1',
    'msf1',
]);

const startsWith = (bytes: Uint8Array, signature: readonly number[]) =>
    signature.every((value, index) => bytes[index] === value);

const textAt = (bytes: Uint8Array, start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end));

export function detectImageType(bytes: Uint8Array): DetectedImageType | null {
    if (startsWith(bytes, JPEG_SIGNATURE)) return 'image/jpeg';
    if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
    if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 12) === 'WEBP') {
        return 'image/webp';
    }
    if (
        textAt(bytes, 4, 8) === 'ftyp' &&
        HEIC_BRANDS.has(textAt(bytes, 8, 12))
    ) {
        return 'image/heic';
    }
    return null;
}
