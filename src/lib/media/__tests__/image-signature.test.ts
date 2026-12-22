import { describe, expect, it } from 'vitest';
import { detectImageType } from '../image-signature';

const bytes = (...parts: Array<number[] | string>) =>
    Buffer.concat(parts.map((part) => Buffer.from(part as string)));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ftyp = (brand: string) => bytes([0, 0, 0, 24], 'ftyp', brand);

describe('detectImageType', () => {
    it.each([
        ['image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0])],
        ['image/png', bytes(PNG)],
        ['image/webp', bytes('RIFF', [1, 2, 3, 4], 'WEBP')],
        ['image/heic', ftyp('heic')],
        ['image/heic', ftyp('mif1')],
    ])('recognises %s from the content', (type, content) => {
        expect(detectImageType(content)).toBe(type);
    });

    it.each([
        ['text', bytes('<html><body>')],
        ['pdf', bytes('%PDF-1.7')],
        ['empty', Buffer.alloc(0)],
        ['riff that is not webp', bytes('RIFF', [1, 2, 3, 4], 'WAVE')],
        ['mp4', ftyp('isom')],
    ])('returns null for %s', (_label, content) => {
        expect(detectImageType(content)).toBeNull();
    });
});
