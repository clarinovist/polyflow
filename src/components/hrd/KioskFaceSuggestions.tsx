'use client';

import { ScanFace } from 'lucide-react';
import type { KioskEmployeeOption } from '@/actions/admin/attendance';
import { kioskButton } from '@/components/kiosk/ui/kiosk-button';

interface Props {
    candidates: KioskEmployeeOption[];
    onPick: (employee: KioskEmployeeOption) => void;
    disabled?: boolean;
}

/** Tombol besar 1-3 kandidat nama dari wajah, di atas kotak cari nama. */
export function KioskFaceSuggestions({ candidates, onPick, disabled }: Props) {
    if (candidates.length === 0) return null;
    return (
        <section aria-label="Saran nama dari wajah" className="mb-4 grid gap-2">
            <p className="flex items-center gap-2 text-base font-semibold text-muted-foreground">
                <ScanFace aria-hidden="true" className="size-5" />
                Apakah ini Anda? Tap nama Anda.
            </p>
            {candidates.map((candidate) => (
                <button
                    key={candidate.id}
                    type="button"
                    className={kioskButton({
                        size: 'xl',
                        tone: 'info',
                        className: 'w-full justify-start',
                    })}
                    onClick={() => onPick(candidate)}
                    disabled={disabled}
                >
                    <span className="min-w-0 truncate">{candidate.name}</span>
                    <span className="font-mono text-base font-normal text-muted-foreground">
                        {candidate.code}
                    </span>
                </button>
            ))}
        </section>
    );
}
