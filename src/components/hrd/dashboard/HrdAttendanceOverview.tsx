'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    getHrdAttendanceOverview,
    type AttendanceOverview,
} from '@/actions/hrd/attendance-overview';
import {
    DEFAULT_OVERVIEW_RANGE_DAYS,
    OVERVIEW_RANGE_PRESETS,
    type OverviewRangeDays,
} from '@/services/hrd/employee-attendance-rate';
import { AttendanceLoadError } from '@/components/hrd/attendance/AttendanceLoadError';
import { AttendanceHeadcountChart } from './AttendanceHeadcountChart';
import { EmployeeAttendanceRateTable } from './EmployeeAttendanceRateTable';
import { formatRate, formatShortDate } from './attendance-overview-format';

const LOAD_ERROR = 'Gagal memuat ringkasan kehadiran';

function useAttendanceOverview(days: OverviewRangeDays) {
    const [data, setData] = useState<AttendanceOverview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const requestSeq = useRef(0);

    const load = useCallback(async (range: OverviewRangeDays) => {
        const seq = ++requestSeq.current;
        setIsLoading(true);
        setError(null);
        try {
            const res = await getHrdAttendanceOverview({ days: range });
            if (seq !== requestSeq.current) return;
            if (res.success && res.data) {
                setData(res.data);
            } else {
                setData(null);
                setError((!res.success && res.error) || LOAD_ERROR);
            }
        } catch {
            if (seq !== requestSeq.current) return;
            setData(null);
            setError(LOAD_ERROR);
        } finally {
            if (seq === requestSeq.current) setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        void load(days);
    }, [days, load]);

    return { data, error, isLoading, retry: () => void load(days) };
}

/** HRD dashboard: team attendance against headcount and per-employee rate. */
export function HrdAttendanceOverview({ showRecapLink = true }: { showRecapLink?: boolean } = {}) {
    const [days, setDays] = useState<OverviewRangeDays>(DEFAULT_OVERVIEW_RANGE_DAYS);
    const { data, error, isLoading, retry } = useAttendanceOverview(days);

    return (
        <Card className="min-w-0">
            <CardHeader className="pb-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                        <CardTitle className="flex items-center gap-2 text-base">
                            <Users className="h-4 w-4" aria-hidden="true" />
                            Kehadiran karyawan
                        </CardTitle>
                        <p className="text-xs text-muted-foreground">
                            {data
                                ? `${formatShortDate(data.from)} – ${formatShortDate(data.to)} (s.d. kemarin), Senin–Sabtu`
                                : 'Senin–Sabtu, s.d. kemarin'}
                        </p>
                    </div>
                    <div className="grid grid-cols-3 gap-1 sm:flex" role="group" aria-label="Rentang hari">
                        {OVERVIEW_RANGE_PRESETS.map((preset) => (
                            <Button
                                key={preset}
                                type="button"
                                size="sm"
                                className="min-h-11 sm:min-h-8"
                                variant={preset === days ? 'default' : 'outline'}
                                aria-pressed={preset === days}
                                onClick={() => setDays(preset)}
                            >
                                {preset} hari
                            </Button>
                        ))}
                    </div>
                </div>
            </CardHeader>
            <CardContent className="min-w-0 space-y-6">
                {error ? (
                    <AttendanceLoadError message={error} onRetry={retry} />
                ) : !data || isLoading ? (
                    <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                        Memuat kehadiran…
                    </p>
                ) : data.employees.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                        Belum ada karyawan aktif.
                    </p>
                ) : (
                    <>
                        <section className="min-w-0 space-y-2" aria-labelledby="hrd-headcount-heading">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 id="hrd-headcount-heading" className="text-sm font-semibold">
                                    Hadir vs total karyawan per hari
                                </h3>
                                <p className="text-sm">
                                    Rata-rata kehadiran{' '}
                                    <span className="font-semibold tabular-nums">{formatRate(data.averageRate)}</span>
                                </p>
                            </div>
                            <AttendanceHeadcountChart days={data.days} />
                        </section>
                        <section className="min-w-0 space-y-2" aria-labelledby="hrd-rate-heading">
                            <h3 id="hrd-rate-heading" className="text-sm font-semibold">
                                Persentase masuk per karyawan (terendah dulu)
                            </h3>
                            <EmployeeAttendanceRateTable rows={data.employees} showRecapLink={showRecapLink} />
                        </section>
                        <p className="text-[11px] text-muted-foreground">
                            Pembagi mengikuti tren Absensi: hari Senin–Sabtu sejak tanggal masuk, hanya
                            karyawan berstatus aktif. Hari libur nasional belum dikecualikan.
                        </p>
                    </>
                )}
            </CardContent>
        </Card>
    );
}
