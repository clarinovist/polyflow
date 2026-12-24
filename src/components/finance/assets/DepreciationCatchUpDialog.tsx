'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { runDepreciationCatchUp } from '@/actions/finance/asset-actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { formatRupiah } from '@/lib/utils/utils';
import { periodKey, sumAmounts } from '@/lib/finance/missed-depreciation';
import type { MissedMonthSummary } from '@/services/finance/depreciation-catch-up-service';

const SELECT_ID = 'depreciation-catch-up-from';
const REQUEST_FAILED_MESSAGE =
    'Gagal memproses susulan. Periksa jurnal lalu coba lagi.';

function monthLabel({ year, month }: MissedMonthSummary): string {
    return new Intl.DateTimeFormat('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** Kirim susulan lalu muat ulang; bulan yang sempat tersimpan ikut terlihat. */
function useCatchUp(onDone: () => void) {
    const [isRunning, setIsRunning] = useState(false);
    const router = useRouter();

    const run = async (from: MissedMonthSummary) => {
        setIsRunning(true);
        try {
            const result = await runDepreciationCatchUp({
                year: from.year,
                month: from.month,
            });
            if (result.success) {
                toast.success(
                    `Susulan selesai: ${result.data.journalCount} jurnal, ${formatRupiah(result.data.total)}.`,
                );
            } else {
                toast.error(result.error);
            }
        } catch (error) {
            console.error('Depreciation catch up failed', error);
            toast.error(REQUEST_FAILED_MESSAGE);
        } finally {
            setIsRunning(false);
            onDone();
            router.refresh();
        }
    };

    return { isRunning, run };
}

function MissedMonthList({ months }: { months: MissedMonthSummary[] }) {
    return (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-md border text-sm">
            {months.map((m) => (
                <li
                    key={periodKey(m)}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                >
                    <span className="flex flex-wrap items-center gap-2">
                        {monthLabel(m)}
                        <span className="text-muted-foreground">
                            {m.assetCount} aset
                        </span>
                        {!m.isPeriodOpen && (
                            <Badge variant="outline">Periode tertutup</Badge>
                        )}
                    </span>
                    <span className="tabular-nums">
                        {formatRupiah(m.total)}
                    </span>
                </li>
            ))}
        </ul>
    );
}

function StartMonthField({
    months,
    value,
    disabled,
    onChange,
}: {
    months: MissedMonthSummary[];
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
}) {
    const start = months.findIndex((m) => periodKey(m) === value);
    const selected = start < 0 ? [] : months.slice(start);

    return (
        <div className="space-y-2">
            <Label htmlFor={SELECT_ID}>Mulai dari bulan</Label>
            <NativeSelect
                id={SELECT_ID}
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            >
                <option value="" disabled>
                    Pilih bulan
                </option>
                {months.map((m) => (
                    <option key={periodKey(m)} value={periodKey(m)}>
                        {monthLabel(m)}
                    </option>
                ))}
            </NativeSelect>
            {selected.length > 0 && (
                <p
                    className="text-sm font-medium"
                    data-testid="catch-up-total"
                >
                    Akan dibukukan {selected.length} bulan, total{' '}
                    {formatRupiah(sumAmounts(selected.map((m) => m.total)))}
                </p>
            )}
        </div>
    );
}

export function DepreciationCatchUpDialog({
    months,
    onClose,
}: {
    months: MissedMonthSummary[];
    onClose: () => void;
}) {
    // Sengaja kosong: Finance harus memilih sendiri bulan mulainya.
    const [fromKey, setFromKey] = useState('');
    const { isRunning, run } = useCatchUp(onClose);

    const from = months.find((m) => periodKey(m) === fromKey);

    return (
        <Dialog open onOpenChange={(open) => !open && !isRunning && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Susulkan penyusutan</DialogTitle>
                    <DialogDescription>
                        Jangan pilih bulan yang sudah tercakup saldo awal atau
                        jurnal manual, karena akan dobel. Jurnal untuk periode
                        tertutup dibukukan dengan tanggal hari ini.
                    </DialogDescription>
                </DialogHeader>
                <MissedMonthList months={months} />
                <StartMonthField
                    months={months}
                    value={fromKey}
                    disabled={isRunning}
                    onChange={setFromKey}
                />
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={isRunning}
                    >
                        Batal
                    </Button>
                    <Button
                        onClick={() => from && run(from)}
                        disabled={!from || isRunning}
                        className="gap-2"
                    >
                        {isRunning && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                        )}
                        {isRunning ? 'Memproses...' : 'Bukukan susulan'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
