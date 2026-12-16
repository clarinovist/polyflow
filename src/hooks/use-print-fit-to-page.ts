'use client';

import { useEffect, type RefObject } from 'react';

/** Kertas F4 (215 × 330 mm) dipakai untuk cetak laporan kas kecil. */
export const F4_PAGE_SIZE = '215mm 330mm';

/**
 * Tinggi area cetak F4: 330 mm − 2 × 10 mm margin @page = 310 mm ≈ 1171 px
 * pada 96 dpi, dikurangi buffer pembulatan agar isi tidak tumpah ke halaman 2.
 */
export const F4_PRINT_HEIGHT_PX = 1160;

/**
 * Batas skala terkecil. Isi yang perlu diperkecil lebih dari ini dicetak
 * ukuran normal dan berlanjut ke halaman berikutnya, karena tulisan di bawah
 * ~85% sulit dibaca. Konten ber-transform tidak terpecah halaman dengan rapi,
 * jadi untuk kasus itu skala dilepas sepenuhnya (skala 1).
 */
export const MIN_PRINT_SCALE = 0.85;

/** Skala cetak untuk tinggi isi tertentu; 1 berarti tanpa skala. */
export function computePrintScale(
    naturalHeightPx: number,
    pageHeightPx: number = F4_PRINT_HEIGHT_PX,
    minScale: number = MIN_PRINT_SCALE,
): number {
    if (naturalHeightPx <= 0) return 1;
    const fit = pageHeightPx / naturalHeightPx;
    if (fit >= 1 || fit < minScale) return 1;
    return fit;
}

function resetScale(content: HTMLElement | null, wrapper: HTMLElement | null) {
    content?.style.removeProperty('transform');
    content?.style.removeProperty('max-width');
    content?.style.removeProperty('width');
    wrapper?.style.removeProperty('height');
    wrapper?.style.removeProperty('overflow');
}

function applyScale(content: HTMLElement, wrapper: HTMLElement) {
    // Reset dulu agar selalu mengukur tinggi alami.
    resetScale(content, wrapper);
    const naturalHeight = content.scrollHeight;
    const scale = computePrintScale(naturalHeight);
    if (scale >= 1) return;

    // .print-container memakai `max-width: 100% !important` saat cetak, yang
    // membatasi `width` walau `width` diberi !important. Netralkan juga,
    // kalau tidak kompensasi lebar di bawah terpotong dan hasil skala hanya
    // mengisi pojok halaman.
    content.style.setProperty('max-width', 'none', 'important');
    content.style.setProperty('width', `${100 / scale}%`, 'important');
    content.style.setProperty('transform', `scale(${scale})`, 'important');
    content.style.transformOrigin = 'top left';
    wrapper.style.height = `${naturalHeight * scale}px`;
    wrapper.style.overflow = 'hidden';
}

/**
 * Saat dicetak, perkecil isi agar muat satu halaman F4 bila cukup diperkecil
 * sampai MIN_PRINT_SCALE; selebihnya dicetak normal dan berlanjut ke halaman 2.
 */
export function usePrintFitToPage(
    contentRef: RefObject<HTMLElement | null>,
    wrapperRef: RefObject<HTMLElement | null>,
) {
    useEffect(() => {
        const onBeforePrint = () => {
            const content = contentRef.current;
            const wrapper = wrapperRef.current;
            if (content && wrapper) applyScale(content, wrapper);
        };
        const onAfterPrint = () =>
            resetScale(contentRef.current, wrapperRef.current);

        window.addEventListener('beforeprint', onBeforePrint);
        window.addEventListener('afterprint', onAfterPrint);
        return () => {
            window.removeEventListener('beforeprint', onBeforePrint);
            window.removeEventListener('afterprint', onAfterPrint);
        };
    }, [contentRef, wrapperRef]);
}
