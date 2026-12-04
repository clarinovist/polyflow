'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Info, LoaderCircle } from 'lucide-react';
import { getInventoryAdjustmentReportDetails } from '@/actions/finance/accounting';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toBusinessDateString } from '@/lib/utils/timezone';
import { formatRupiah } from '@/lib/utils/utils';
import type { InventoryAdjustmentReportDetails } from '@/services/accounting/inventory-adjustment-report-service';
import { InventoryAdjustmentEventsTable } from './InventoryAdjustmentEventsTable';
import { InventoryAdjustmentProductRecap } from './InventoryAdjustmentProductRecap';
import { inventoryAdjustmentCsvFilename } from './inventory-adjustment-table';

interface InventoryAdjustmentDetailsDialogProps {
    account: {
        id: string;
        code: string;
        name: string;
        type: string;
        netBalance: number;
    } | null;
    startDate: Date;
    endDate: Date;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

type DialogTab = 'events' | 'recap';

function useAdjustmentDetails(
    accountId: string | null,
    open: boolean,
    startDate: Date,
    endDate: Date,
) {
    const [details, setDetails] =
        useState<InventoryAdjustmentReportDetails | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || !accountId) return;

        let active = true;
        setLoading(true);
        setError(null);
        setDetails(null);

        void getInventoryAdjustmentReportDetails(accountId, startDate, endDate)
            .then((result) => {
                if (!active) return;
                if (result.success) {
                    setDetails(
                        result.data as unknown as InventoryAdjustmentReportDetails,
                    );
                } else {
                    setError(result.error);
                }
            })
            .catch(() => {
                if (active) {
                    setError('Rincian penyesuaian belum dapat dimuat.');
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [accountId, endDate, open, startDate]);

    return { details, loading, error };
}

function EventsTab({
    details,
    loading,
    error,
    isLoss,
    startDate,
    endDate,
}: {
    details: InventoryAdjustmentReportDetails | null;
    loading: boolean;
    error: string | null;
    isLoss: boolean;
    startDate: Date;
    endDate: Date;
}) {
    if (loading) {
        return (
            <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground">
                <LoaderCircle className="h-5 w-5 animate-spin" />
                Memuat kejadian stok...
            </div>
        );
    }
    if (error) {
        return (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
                {error}
            </div>
        );
    }
    if (!details) return null;

    return (
        <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border bg-muted/20 p-4">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Total dampak
                    </p>
                    <p
                        className={`mt-1 text-xl font-bold ${isLoss ? 'text-red-600' : 'text-emerald-600'}`}
                    >
                        {formatRupiah(details.totalAmount)}
                    </p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-4">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Kejadian stok
                    </p>
                    <p className="mt-1 text-xl font-bold">
                        {details.eventCount}
                    </p>
                </div>
            </div>

            {details.events.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                    Tidak ada kejadian stock adjustment yang terhubung untuk
                    periode ini.
                </div>
            ) : (
                <InventoryAdjustmentEventsTable
                    events={details.events}
                    csvFilename={inventoryAdjustmentCsvFilename(
                        details.accountCode,
                        details.direction,
                        toBusinessDateString(startDate),
                        toBusinessDateString(endDate),
                    )}
                />
            )}

            <div className="flex gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                    “Biaya diinferensikan” berarti movement lama tidak menyimpan
                    snapshot unit cost. Nominal rupiah tetap berasal dari jurnal
                    yang sudah diposting.
                </p>
            </div>
        </div>
    );
}

export function InventoryAdjustmentDetailsDialog({
    account,
    startDate,
    endDate,
    open,
    onOpenChange,
}: InventoryAdjustmentDetailsDialogProps) {
    const { details, loading, error } = useAdjustmentDetails(
        account?.id ?? null,
        open,
        startDate,
        endDate,
    );
    const [tab, setTab] = useState<DialogTab>('events');

    const direction =
        details?.direction ?? (account?.type === 'EXPENSE' ? 'LOSS' : 'GAIN');
    const isLoss = direction === 'LOSS';

    const handleOpenChange = (next: boolean) => {
        if (!next) setTab('events');
        onOpenChange(next);
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-6xl">
                <DialogHeader className="border-b px-5 py-5 pr-12 sm:px-6">
                    <div className="flex items-start gap-3">
                        <div
                            className={`mt-0.5 rounded-full p-2 ${isLoss ? 'bg-red-500/10 text-red-600' : 'bg-emerald-500/10 text-emerald-600'}`}
                        >
                            {isLoss ? (
                                <ArrowDown className="h-5 w-5" />
                            ) : (
                                <ArrowUp className="h-5 w-5" />
                            )}
                        </div>
                        <div className="min-w-0 space-y-1">
                            <DialogTitle>
                                {isLoss
                                    ? 'Stok berkurang karena penyesuaian'
                                    : 'Stok bertambah karena penyesuaian'}
                            </DialogTitle>
                            <DialogDescription>
                                {isLoss
                                    ? 'Stok yang dicatat lebih kecil daripada stok sistem, umumnya dari hasil opname. Selisih ini mengurangi nilai persediaan dan laba.'
                                    : 'Stok yang dicatat lebih besar daripada stok sistem, umumnya dari hasil opname. Selisih ini menambah nilai persediaan dan laba, bukan pendapatan penjualan.'}
                            </DialogDescription>
                        </div>
                    </div>
                </DialogHeader>

                <Tabs
                    value={tab}
                    onValueChange={(value) => setTab(value as DialogTab)}
                    className="flex min-h-0 min-w-0 flex-col"
                >
                    <div className="border-b px-5 pt-3 pb-3 sm:px-6">
                        <TabsList>
                            <TabsTrigger value="events">
                                {isLoss ? 'Kejadian kurang' : 'Kejadian lebih'}
                            </TabsTrigger>
                            <TabsTrigger value="recap">
                                Rekap per produk (lebih + kurang)
                            </TabsTrigger>
                        </TabsList>
                    </div>
                    <div className="max-h-[calc(92dvh-12rem)] min-w-0 overflow-y-auto px-5 py-5 sm:px-6">
                        <TabsContent value="events" className="mt-0">
                            <EventsTab
                                details={details}
                                loading={loading}
                                error={error}
                                isLoss={isLoss}
                                startDate={startDate}
                                endDate={endDate}
                            />
                        </TabsContent>
                        <TabsContent value="recap" className="mt-0">
                            {open && (
                                <InventoryAdjustmentProductRecap
                                    startDate={startDate}
                                    endDate={endDate}
                                />
                            )}
                        </TabsContent>
                    </div>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
