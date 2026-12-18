'use client';

import type { ReactNode } from 'react';

import { cn } from '@/lib/utils/utils';

interface StickySaveBarProps {
    /** Teks status, mis. "Ada perubahan yang belum disimpan" atau alasan Simpan nonaktif. */
    status?: ReactNode;
    /** Tombol aksi (Batalkan, Simpan). */
    children: ReactNode;
    isHighlighted?: boolean;
    className?: string;
}

/** Bar simpan yang menempel di bawah layar agar status dan tombol Simpan selalu terlihat. */
export function StickySaveBar({
    status,
    children,
    isHighlighted = false,
    className,
}: StickySaveBarProps) {
    return (
        <div
            className={cn(
                'sticky bottom-0 z-20 -mx-1 flex flex-col gap-2 border-t bg-background/95 px-3 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:flex-row sm:items-center sm:justify-between',
                isHighlighted && 'border-amber-300',
                className,
            )}
        >
            <div
                role="status"
                aria-live="polite"
                className={cn(
                    'text-sm',
                    isHighlighted
                        ? 'font-medium text-amber-800 dark:text-amber-300'
                        : 'text-muted-foreground',
                )}
            >
                {status}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {children}
            </div>
        </div>
    );
}
