// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import {
    computePrintScale,
    F4_PRINT_HEIGHT_PX,
    MIN_PRINT_SCALE,
    usePrintFitToPage,
} from '../use-print-fit-to-page';

afterEach(cleanup);

describe('computePrintScale', () => {
    it('keeps content that already fits one F4 page at full size', () => {
        expect(computePrintScale(F4_PRINT_HEIGHT_PX)).toBe(1);
        expect(computePrintScale(500)).toBe(1);
    });

    it('shrinks slightly taller content to fit one page', () => {
        expect(computePrintScale(F4_PRINT_HEIGHT_PX / 0.9)).toBeCloseTo(0.9, 5);
    });

    it('shrinks down to the floor exactly', () => {
        expect(computePrintScale(F4_PRINT_HEIGHT_PX / MIN_PRINT_SCALE)).toBeCloseTo(MIN_PRINT_SCALE, 5);
    });

    it('prints long content at full size across pages instead of shrinking below the floor', () => {
        expect(computePrintScale(F4_PRINT_HEIGHT_PX * 2)).toBe(1);
    });

    it('treats an unmeasured (zero) height as no scaling', () => {
        expect(computePrintScale(0)).toBe(1);
    });
});

function setup(naturalHeight: number) {
    const content = document.createElement('div');
    const wrapper = document.createElement('div');
    Object.defineProperty(content, 'scrollHeight', { value: naturalHeight });
    renderHook(() => usePrintFitToPage({ current: content }, { current: wrapper }));
    return { content, wrapper };
}

describe('usePrintFitToPage', () => {
    it('scales on beforeprint and restores on afterprint', () => {
        const { content, wrapper } = setup(F4_PRINT_HEIGHT_PX / 0.9);

        window.dispatchEvent(new Event('beforeprint'));
        expect(content.style.transform).toMatch(/^scale\(0\.9/);
        expect(wrapper.style.overflow).toBe('hidden');

        window.dispatchEvent(new Event('afterprint'));
        expect(content.style.transform).toBe('');
        expect(wrapper.style.height).toBe('');
    });

    it('leaves long content unscaled so it paginates', () => {
        const { content, wrapper } = setup(F4_PRINT_HEIGHT_PX * 2);

        window.dispatchEvent(new Event('beforeprint'));
        expect(content.style.transform).toBe('');
        expect(wrapper.style.overflow).toBe('');
    });
});
