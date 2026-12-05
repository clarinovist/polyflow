'use client';

import { getFactoryMonitorCosts } from '@/actions/production/factory-monitor-costs';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { FactoryMonitorCosts } from '@/services/production/factory-monitor/types';
import { CostSeriesCard } from './CostSeriesCard';
import { MonitorRequestContent } from './MonitorRequestContent';
import { useMonitorRequest } from './useMonitorRequest';

const COST_MONTHS = 6;
const LOAD_ERROR = 'Gagal memuat biaya produksi per unit';
const LOADING_TEXT = 'Memuat biaya produksi…';
const FINISHED_NOTE = 'Hanya SPK yang selesai di bulan itu.';
const CONVERSION_NOTE =
    'Konversi jurnal = biaya dari akun jurnal yang dipilih di Pengaturan Biaya Produksi (bisa memuat upah).';
const SESSION_LABOR_NOTE =
    'Tenaga kerja dihitung dari jam sesi kiosk; tenant ini belum memakai biaya konversi jurnal.';

function loadCosts(months: number) {
    return getFactoryMonitorCosts({ months });
}

function CostNotes({ conversionEnabled }: { conversionEnabled: boolean }) {
    return (
        <div className="space-y-1 text-[11px] text-muted-foreground">
            <p>{FINISHED_NOTE}</p>
            <p>{conversionEnabled ? CONVERSION_NOTE : SESSION_LABOR_NOTE}</p>
        </div>
    );
}

function CostBody({ costs }: { costs: FactoryMonitorCosts }) {
    return (
        <>
            {costs.series.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">
                    {`Belum ada SPK selesai dalam ${COST_MONTHS} bulan terakhir.`}
                </p>
            ) : (
                costs.series.map((series) => (
                    <CostSeriesCard
                        key={`${series.process}-${series.unit}`}
                        series={series}
                        conversionEnabled={costs.conversionEnabled}
                    />
                ))
            )}
            <CostNotes conversionEnabled={costs.conversionEnabled} />
        </>
    );
}

/** Admin-only HPP per unit. The page mounts it for ADMIN only; the server re-checks the role. */
export function FactoryCostTrends() {
    const { data, error, isLoading, retry } = useMonitorRequest<
        FactoryMonitorCosts,
        number
    >(loadCosts, COST_MONTHS, LOAD_ERROR);

    return (
        <Card className="min-w-0">
            <CardHeader className="pb-3">
                <CardTitle className="text-base">
                    Biaya produksi per unit (Admin)
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                    {`${COST_MONTHS} bulan terakhir, s.d. bulan berjalan`}
                </p>
            </CardHeader>
            <CardContent className="min-w-0 space-y-6">
                <MonitorRequestContent
                    data={data}
                    error={error}
                    isLoading={isLoading}
                    onRetry={retry}
                    loadingText={LOADING_TEXT}
                >
                    {(costs) => <CostBody costs={costs} />}
                </MonitorRequestContent>
            </CardContent>
        </Card>
    );
}
