'use client';

import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils/utils';
import type { OutcomeTone } from './faceEnrollmentMessages';
import type { ResultItem } from './useFaceEnrollmentActions';

const TONE_CLASS: Record<OutcomeTone, string> = {
    success: 'text-foreground',
    warning: 'text-muted-foreground',
    error: 'text-destructive',
};

interface Props {
    progress: string | null;
    results: readonly ResultItem[];
}

/** Menempel di bawah layar supaya terlihat walau daftar karyawan panjang. */
export function FaceUploadResults({ progress, results }: Props) {
    if (!progress && results.length === 0) return null;
    return (
        <div className="sticky bottom-2 z-10 max-h-56 space-y-2 overflow-y-auto rounded-lg border bg-card p-3 text-sm shadow-md">
            {progress ? (
                <p className="flex items-center gap-2" role="status">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    {progress}
                </p>
            ) : null}
            <ul className="space-y-2">
                {results.map((item) => (
                    <li key={item.id}>
                        <p className="break-words font-medium">{item.label}</p>
                        <p
                            role={item.tone === 'error' ? 'alert' : 'status'}
                            className={cn(TONE_CLASS[item.tone])}
                        >
                            {item.message}
                        </p>
                    </li>
                ))}
            </ul>
        </div>
    );
}
