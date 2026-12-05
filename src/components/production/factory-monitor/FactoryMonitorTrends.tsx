'use client';

import { useState } from 'react';
import { getFactoryMonitorTrends } from '@/actions/production/factory-monitor';
import { formatShortDate } from '@/components/hrd/dashboard/attendance-overview-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    DEFAULT_OVERVIEW_RANGE_DAYS,
    OVERVIEW_RANGE_PRESETS,
    type OverviewRangeDays,
} from '@/services/hrd/employee-attendance-rate';
import type { FactoryMonitorTrends as TrendsData } from '@/services/production/factory-monitor/types';
import { AffalSection } from './AffalSection';
import { DowntimeSection } from './DowntimeSection';
import { MonitorRequestContent } from './MonitorRequestContent';
import { OnTimeSection } from './OnTimeSection';
import { OutputPerPresentSection } from './OutputPerPresentSection';
import { OutputTrendSection } from './OutputTrendSection';
import { QueueAgingSection } from './QueueAgingSection';
import { RealizationSection } from './RealizationSection';
import { useMonitorRequest } from './useMonitorRequest';

const LOAD_ERROR = 'Gagal memuat tren pabrik';
const LOADING_TEXT = 'Memuat tren pabrik…';

function loadTrends(days: number) {
    return getFactoryMonitorTrends({ days });
}

function trendsSubtitle(data: TrendsData | null): string {
    if (!data) return 's.d. kemarin';
    return `${formatShortDate(data.from)} – ${formatShortDate(data.to)} (s.d. kemarin)`;
}

function RangeButtons({
    value,
    onChange,
}: {
    value: OverviewRangeDays;
    onChange: (days: OverviewRangeDays) => void;
}) {
    return (
        <div
            className="grid grid-cols-3 gap-1 sm:flex"
            role="group"
            aria-label="Rentang hari"
        >
            {OVERVIEW_RANGE_PRESETS.map((preset) => (
                <Button
                    key={preset}
                    type="button"
                    size="sm"
                    className="min-h-11 sm:min-h-8"
                    variant={preset === value ? 'default' : 'outline'}
                    aria-pressed={preset === value}
                    onClick={() => onChange(preset)}
                >
                    {`${preset} hari`}
                </Button>
            ))}
        </div>
    );
}

function TrendsBody({ data }: { data: TrendsData }) {
    return (
        <>
            <OutputTrendSection section={data.output} />
            <DowntimeSection section={data.downtime} />
            <QueueAgingSection section={data.queues} />
            <AffalSection section={data.affal} />
            <RealizationSection section={data.realization} />
            <OnTimeSection section={data.onTime} />
            <OutputPerPresentSection section={data.outputPerPresent} />
        </>
    );
}

/** Kepala Pabrik and Admin trend card: seven blocks, each with its own availability. */
export function FactoryMonitorTrends() {
    const [days, setDays] = useState<OverviewRangeDays>(
        DEFAULT_OVERVIEW_RANGE_DAYS,
    );
    const { data, error, isLoading, retry } = useMonitorRequest<
        TrendsData,
        number
    >(loadTrends, days, LOAD_ERROR);

    return (
        <Card className="min-w-0">
            <CardHeader className="pb-3">
                <div className="flex flex-col gap-3">
                    <div className="min-w-0">
                        <CardTitle className="text-base">Tren pabrik</CardTitle>
                        <p className="text-xs text-muted-foreground">
                            {trendsSubtitle(data)}
                        </p>
                    </div>
                    <RangeButtons value={days} onChange={setDays} />
                </div>
            </CardHeader>
            <CardContent className="min-w-0 space-y-6">
                <MonitorRequestContent
                    data={data}
                    error={error}
                    isLoading={isLoading}
                    onRetry={retry}
                    loadingText={LOADING_TEXT}
                >
                    {(trends) => <TrendsBody data={trends} />}
                </MonitorRequestContent>
            </CardContent>
        </Card>
    );
}
