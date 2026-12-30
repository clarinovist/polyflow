'use client';

import * as React from 'react';
import {
    ChevronLeft,
    ChevronRight,
    Calendar as CalendarIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils/utils';
import {
    addUtcDays,
    payWeekFor,
    type PayCutoff,
} from '@/services/hrd/pay-period';
import { DEFAULT_WEEK_START_DAY } from '@/services/hrd/week-range';

const NO_CUTOFFS: readonly PayCutoff[] = [];

/** Batas minggu disimpan sebagai tanggal UTC; label ikut UTC agar tidak bergeser di zona WIB. */
const dayMonthFormat = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
});
const fullDateFormat = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

interface WeekPickerProps {
    currentDate: Date;
    onDateChange: (date: { from: Date; to: Date }) => void;
    className?: string;
    /** Hari pertama minggu (0 = Minggu … 6 = Sabtu); bawaan Senin. */
    weekStartDay?: number;
    /** Cut off khusus gaji mingguan; periodenya bisa lebih pendek atau panjang. */
    cutoffs?: readonly PayCutoff[];
    /** Tanggal hari ini menurut server (WIB); bawaan jam perangkat. */
    today?: Date;
}

export function WeekPicker({
    currentDate,
    onDateChange,
    className,
    weekStartDay = DEFAULT_WEEK_START_DAY,
    cutoffs = NO_CUTOFFS,
    today,
}: WeekPickerProps) {
    const weekOf = (date: Date) => {
        const { weekStart, weekEnd } = payWeekFor(date, {
            weekStartDay,
            cutoffs,
        });
        return { from: weekStart, to: weekEnd };
    };
    const { from: ws, to: we } = weekOf(currentDate);

    // Lewat tepi periode, bukan 7 hari: periode dengan cut off khusus bisa terlewat.
    const handlePrev = () => onDateChange(weekOf(addUtcDays(ws, -1)));
    const handleNext = () => onDateChange(weekOf(addUtcDays(we, 1)));

    const thisWeek = () => weekOf(today ?? new Date());

    const handleThisWeek = () => {
        onDateChange(thisWeek());
    };

    const isThisWeek = ws.getTime() === thisWeek().from.getTime();

    return (
        <div className={cn('flex items-center gap-2', className)}>
            <div className="flex items-center border rounded-md bg-background overflow-hidden">
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 rounded-none border-r"
                    onClick={handlePrev}
                >
                    <ChevronLeft className="h-4 w-4" />
                </Button>
                <div className="flex items-center gap-2 px-4 py-1.5 min-w-[200px] justify-center text-sm font-medium">
                    <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                    <span>
                        {dayMonthFormat.format(ws)} —{' '}
                        {fullDateFormat.format(we)}
                    </span>
                </div>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 rounded-none border-l"
                    onClick={handleNext}
                >
                    <ChevronRight className="h-4 w-4" />
                </Button>
            </div>
            <Button
                variant="outline"
                size="sm"
                className={cn(
                    'text-xs h-9 px-3',
                    isThisWeek &&
                        'bg-muted text-muted-foreground cursor-default hover:bg-muted',
                )}
                onClick={handleThisWeek}
                disabled={isThisWeek}
            >
                Minggu Ini
            </Button>
        </div>
    );
}
