'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface RosterPeriod {
    from: string;
    to: string;
}

export interface RosterColumnHead {
    /** null = kolom "Belum diatur". */
    shiftId: string | null;
    title: string;
    subtitle?: string;
}

interface PeriodBarProps {
    value: RosterPeriod;
    isBusy: boolean;
    isLoading: boolean;
    onChange: (next: RosterPeriod) => void;
    onShow: () => void;
}

/** Input tanggal "Dari"/"Sampai" dan tombol untuk memuat jadwal periode itu. */
export function ShiftRosterPeriodBar({
    value,
    isBusy,
    isLoading,
    onChange,
    onShow,
}: PeriodBarProps) {
    return (
        <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
                <Label htmlFor="roster-from">Dari</Label>
                <Input
                    id="roster-from"
                    type="date"
                    value={value.from}
                    disabled={isBusy}
                    onChange={(e) =>
                        onChange({ ...value, from: e.target.value })
                    }
                />
            </div>
            <div className="space-y-1">
                <Label htmlFor="roster-to">Sampai</Label>
                <Input
                    id="roster-to"
                    type="date"
                    value={value.to}
                    disabled={isBusy}
                    onChange={(e) => onChange({ ...value, to: e.target.value })}
                />
            </div>
            <Button
                variant="outline"
                disabled={isBusy || !value.from || !value.to}
                onClick={onShow}
            >
                {isLoading ? 'Memuat…' : 'Tampilkan'}
            </Button>
        </div>
    );
}

interface MoveBarProps {
    query: string;
    columns: readonly RosterColumnHead[];
    isMoveDisabled: boolean;
    onQueryChange: (query: string) => void;
    onMove: (targetShiftId: string | null) => void;
}

/** Kotak cari dan tombol "Pindahkan yang dicentang ke ...". */
export function ShiftRosterMoveBar({
    query,
    columns,
    isMoveDisabled,
    onQueryChange,
    onMove,
}: MoveBarProps) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Input
                type="search"
                aria-label="Cari karyawan"
                placeholder="Cari nama atau kode"
                className="max-w-[260px]"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
            />
            <span className="text-sm text-muted-foreground">
                Pindahkan yang dicentang ke
            </span>
            {columns.map((column) => (
                <Button
                    key={column.shiftId ?? 'unassigned'}
                    variant="outline"
                    size="sm"
                    aria-label={`Pindahkan yang dicentang ke ${column.title}`}
                    disabled={isMoveDisabled}
                    onClick={() => onMove(column.shiftId)}
                >
                    {column.title}
                </Button>
            ))}
        </div>
    );
}
