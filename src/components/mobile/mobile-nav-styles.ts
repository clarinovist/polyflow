import { cn } from '@/lib/utils/utils';

/**
 * Dua mode menu bawah. `work` (sales, gudang, karyawan) terang dengan pil teal;
 * `decision` (admin, supervisor, marketing) navy dengan garis emas di atas ikon aktif.
 */
export type MobileNavTone = 'work' | 'decision';

export const NAV_CONTAINER_CLASS: Record<MobileNavTone, string> = {
    work: 'fixed right-0 bottom-0 left-0 z-50 border-t bg-background',
    decision:
        'fixed right-0 bottom-0 left-0 z-50 border-t-0 bg-brand-navy-deep',
};

/** Menu bertumpuk (portal, admin): tinggi minimum dan ruang aman di bawah. */
export const STACKED_NAV_CLASS =
    'flex min-h-16 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-lg';

/** Tinggi sentuh menu bertumpuk, minimal 44px. */
export const STACKED_NAV_ITEM_CLASS = 'min-h-11 flex-1';

const NAV_LINK_BASE_CLASS =
    'group relative flex min-w-0 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors';

interface NavLinkToneClasses {
    padding: string;
    active: string;
    inactive: string;
}

const NAV_LINK_CLASS_BY_TONE: Record<MobileNavTone, NavLinkToneClasses> = {
    work: {
        padding: 'px-0.5',
        active: 'font-semibold text-brand-teal dark:text-brand-teal-light',
        inactive: 'text-muted-foreground active:text-brand-teal',
    },
    decision: {
        padding: 'px-1',
        active: 'font-semibold text-white',
        inactive: 'text-white/60 active:text-white',
    },
};

/** Kelas tautan menu bawah. Tinggi sentuh diatur pemanggil (60px kerja, 44px menu bertumpuk). */
export function mobileNavLinkClass(
    tone: MobileNavTone,
    active: boolean,
): string {
    const classes = NAV_LINK_CLASS_BY_TONE[tone];
    return cn(
        NAV_LINK_BASE_CLASS,
        classes.padding,
        active ? classes.active : classes.inactive,
    );
}
