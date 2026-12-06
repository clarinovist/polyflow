import type { ReactNode } from 'react';
import { cn } from '@/lib/utils/utils';
import type { MobileNavTone } from './mobile-nav-styles';

interface MobileNavActiveMarkerProps {
    tone: MobileNavTone;
    active: boolean;
    children: ReactNode;
}

const GOLD_BAR_CLASS =
    'absolute top-0 right-[30%] left-[30%] h-[3px] rounded-b bg-brand-gold-light';

/**
 * Penanda menu aktif. Mode keputusan menambah garis emas di tepi atas tautan;
 * mode kerja membungkus ikon dengan pil teal yang hanya diberi warna saat aktif.
 */
export function MobileNavActiveMarker({
    tone,
    active,
    children,
}: MobileNavActiveMarkerProps) {
    if (tone === 'decision') {
        return (
            <>
                {active && (
                    <span aria-hidden="true" className={GOLD_BAR_CLASS} />
                )}
                {children}
            </>
        );
    }
    return (
        <span
            className={cn(
                'rounded-full px-4 py-1 transition-colors',
                active && 'bg-brand-teal/10',
            )}
        >
            {children}
        </span>
    );
}
