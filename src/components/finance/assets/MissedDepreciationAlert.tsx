'use client';

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { formatRupiah } from '@/lib/utils/utils';
import { sumAmounts } from '@/lib/finance/missed-depreciation';
import type { MissedMonthSummary } from '@/services/finance/depreciation-catch-up-service';
import { DepreciationCatchUpDialog } from './DepreciationCatchUpDialog';

interface MissedDepreciationAlertProps {
    months: MissedMonthSummary[];
    loadError?: string | null;
}

/** Peringatan bulan penyusutan yang belum dibukukan beserta tombol susulkan. */
export function MissedDepreciationAlert({
    months,
    loadError,
}: MissedDepreciationAlertProps) {
    const [isOpen, setIsOpen] = useState(false);

    if (loadError) {
        return (
            <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>
                    Penyusutan yang terlewat tidak bisa diperiksa
                </AlertTitle>
                <AlertDescription>{loadError}</AlertDescription>
            </Alert>
        );
    }
    if (months.length === 0) return null;

    const total = sumAmounts(months.map((m) => m.total));

    return (
        <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>
                {months.length} bulan penyusutan belum dibukukan
            </AlertTitle>
            <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span>Total {formatRupiah(total)}</span>
                <Button size="sm" onClick={() => setIsOpen(true)}>
                    Susulkan
                </Button>
            </AlertDescription>
            {isOpen && (
                <DepreciationCatchUpDialog
                    months={months}
                    onClose={() => setIsOpen(false)}
                />
            )}
        </Alert>
    );
}
