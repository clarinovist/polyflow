'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface RosterPeriod {
    from: string;
    to: string;
}

export interface RosterColumnHead {
    /** null = kolom "Tanpa jadwal periode ini". */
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

export const PERIOD_ORDER_ERROR =
    'Tanggal sampai tidak boleh sebelum tanggal dari';

/** Tanggal sampai lebih awal dari tanggal dari (kosong dianggap belum diisi, bukan salah). */
export function isPeriodReversed(value: RosterPeriod): boolean {
    return Boolean(value.from && value.to && value.to < value.from);
}

/** Input tanggal "Dari"/"Sampai" dan tombol untuk memuat jadwal periode itu. */
export function ShiftRosterPeriodBar({
    value,
    isBusy,
    isLoading,
    onChange,
    onShow,
}: PeriodBarProps) {
    const isReversed = isPeriodReversed(value);
    return (
        <div className="space-y-1">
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
                        aria-invalid={isReversed}
                        aria-describedby={
                            isReversed ? 'roster-to-error' : undefined
                        }
                        onChange={(e) =>
                            onChange({ ...value, to: e.target.value })
                        }
                    />
                </div>
                <Button
                    variant="outline"
                    disabled={isBusy || !value.from || !value.to || isReversed}
                    onClick={onShow}
                >
                    {isLoading ? 'Memuat…' : 'Tampilkan'}
                </Button>
            </div>
            {isReversed && (
                <p id="roster-to-error" className="text-xs text-destructive">
                    {PERIOD_ORDER_ERROR}
                </p>
            )}
        </div>
    );
}

interface MoveBarProps {
    query: string;
    columns: readonly RosterColumnHead[];
    isMoveDisabled: boolean;
    selectedCount: number;
    /** Yang dicentang tetapi tersembunyi oleh pencarian; tetap ikut dipindahkan. */
    hiddenSelectedCount: number;
    onQueryChange: (query: string) => void;
    onClearSelection: () => void;
    onMove: (targetShiftId: string | null) => void;
}

/** "3 dipilih" atau "3 dipilih (2 tidak tampil karena pencarian)". */
export function describeSelection(
    selectedCount: number,
    hiddenSelectedCount: number,
): string {
    const base = `${selectedCount} dipilih`;
    return hiddenSelectedCount > 0
        ? `${base} (${hiddenSelectedCount} tidak tampil karena pencarian)`
        : base;
}

/** Kotak cari, penghitung pilihan, dan tombol "Pindahkan yang dicentang ke ..."; menempel di atas papan. */
export function ShiftRosterMoveBar({
    query,
    columns,
    isMoveDisabled,
    selectedCount,
    hiddenSelectedCount,
    onQueryChange,
    onClearSelection,
    onMove,
}: MoveBarProps) {
    return (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
            <Input
                type="search"
                aria-label="Cari karyawan"
                placeholder="Cari nama atau kode"
                className="max-w-[260px]"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
            />
            <span
                data-testid="roster-selection-count"
                aria-live="polite"
                className="text-sm font-medium"
            >
                {describeSelection(selectedCount, hiddenSelectedCount)}
            </span>
            <Button
                variant="ghost"
                size="sm"
                disabled={selectedCount === 0}
                onClick={onClearSelection}
            >
                Hapus pilihan
            </Button>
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
