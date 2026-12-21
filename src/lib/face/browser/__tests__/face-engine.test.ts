// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { snapshotImage } from '../face-engine';

const context = {
    drawImage: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        context as unknown as CanvasRenderingContext2D,
    );
});

afterEach(() => vi.restoreAllMocks());

const bitmap = (width: number, height: number) =>
    ({ width, height, close: vi.fn() }) as unknown as ImageBitmap;

describe('snapshotImage', () => {
    it('draws a bitmap at its own size without flipping by default', () => {
        const canvas = snapshotImage(bitmap(640, 480));

        expect(canvas).not.toBeNull();
        expect(canvas?.width).toBe(640);
        expect(canvas?.height).toBe(480);
        expect(context.drawImage).toHaveBeenCalledWith(
            expect.anything(),
            0,
            0,
            640,
            480,
        );
        expect(context.translate).not.toHaveBeenCalled();
        expect(context.scale).not.toHaveBeenCalled();
    });

    it('uses the natural size of an HTMLImageElement', () => {
        const image = document.createElement('img');
        Object.defineProperty(image, 'naturalWidth', { value: 720 });
        Object.defineProperty(image, 'naturalHeight', { value: 540 });

        const canvas = snapshotImage(image);

        expect(canvas?.width).toBe(720);
        expect(canvas?.height).toBe(540);
    });

    it('mirrors horizontally before drawing when asked (undo the stored selfie flip)', () => {
        snapshotImage(bitmap(300, 200), { mirror: true });

        expect(context.translate).toHaveBeenCalledWith(300, 0);
        expect(context.scale).toHaveBeenCalledWith(-1, 1);
        expect(context.translate.mock.invocationCallOrder[0]).toBeLessThan(
            context.drawImage.mock.invocationCallOrder[0],
        );
    });

    it('returns null for an empty image', () => {
        expect(snapshotImage(bitmap(0, 0))).toBeNull();
        expect(context.drawImage).not.toHaveBeenCalled();
    });

    it('throws when the canvas is unsupported', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

        expect(() => snapshotImage(bitmap(10, 10))).toThrow('Canvas tidak didukung');
    });
});
