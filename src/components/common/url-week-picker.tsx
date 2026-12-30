'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { WeekPicker } from '@/components/ui/week-picker';
import type { PayCutoff } from '@/services/hrd/pay-period';

interface Props {
    currentDate: Date;
    paramName?: string;
    basePath?: string;
    /** Hari pertama minggu (0 = Minggu … 6 = Sabtu); bawaan Senin. */
    weekStartDay?: number;
    /** Cut off khusus gaji mingguan. */
    cutoffs?: readonly PayCutoff[];
    /** Tanggal hari ini menurut server (WIB); bawaan jam perangkat. */
    today?: Date;
}

/** WeekPicker that syncs the selected week to a URL search-param (?date=YYYY-MM-DD). */
export function UrlWeekPicker({
    currentDate,
    paramName = 'date',
    basePath,
    weekStartDay,
    cutoffs,
    today,
}: Props) {
    const router = useRouter();
    const sp = useSearchParams();

    const onDateChange = (d: { from: Date; to: Date }) => {
        const params = new URLSearchParams(sp.toString());
        // Any date inside the target week resolves server-side to the tenant's pay week.
        params.set(paramName, d.from.toISOString().slice(0, 10));
        router.push(`${basePath ?? ''}?${params.toString()}`);
    };

    return (
        <WeekPicker
            currentDate={currentDate}
            onDateChange={onDateChange}
            weekStartDay={weekStartDay}
            cutoffs={cutoffs}
            today={today}
        />
    );
}
