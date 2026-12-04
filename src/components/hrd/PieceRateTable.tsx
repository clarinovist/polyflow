'use client';

import { useState, useTransition } from 'react';
import { MachineType } from '@prisma/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { upsertProcessPieceRate } from '@/actions/hrd/piece-rates';
import { toast } from 'sonner';

type RateRow = {
    id: string | null;
    machineType: MachineType;
    ratePerKg: number;
    status: string;
};

const MACHINE_TYPE_LABEL: Record<MachineType, string> = {
    MIXER: 'Mixer',
    EXTRUDER: 'Extruder',
    REWINDER: 'Rewinder',
    PACKER: 'Packer',
    GRANULATOR: 'Granulator',
};

function machineLabel(type: MachineType): string {
    return MACHINE_TYPE_LABEL[type] ?? type;
}

/** Draf input sebagai teks supaya mengosongkan kolom tidak langsung jadi 0. */
function parseRate(draft: string): number | null {
    const value = Number(draft.trim().replace(',', '.'));
    return draft.trim() !== '' && Number.isFinite(value) && value >= 0
        ? value
        : null;
}

export function PieceRateTable({ initialRows }: { initialRows: RateRow[] }) {
    const [rows, setRows] = useState(initialRows);
    const [drafts, setDrafts] = useState<Record<string, string>>(() =>
        Object.fromEntries(
            initialRows.map((r) => [r.machineType, String(r.ratePerKg)]),
        ),
    );
    const [savingType, setSavingType] = useState<MachineType | null>(null);
    const [, startTransition] = useTransition();

    const save = (row: RateRow) => {
        const ratePerKg = parseRate(drafts[row.machineType] ?? '');
        if (ratePerKg === null) {
            toast.error('Isi tarif dengan angka 0 atau lebih');
            return;
        }
        setSavingType(row.machineType);
        startTransition(async () => {
            try {
                const res = await upsertProcessPieceRate({
                    machineType: row.machineType,
                    ratePerKg,
                    status: ratePerKg > 0 ? 'ACTIVE' : 'INACTIVE',
                });
                if (res.success) {
                    if (res.data) {
                        const saved = res.data;
                        setRows((prev) =>
                            prev.map((r) =>
                                r.machineType === row.machineType
                                    ? { ...r, ...saved }
                                    : r,
                            ),
                        );
                    }
                    toast.success(
                        `Tarif ${machineLabel(row.machineType)} disimpan`,
                    );
                } else {
                    toast.error(res.error || 'Gagal menyimpan tarif');
                }
            } finally {
                setSavingType(null);
            }
        });
    };

    return (
        <div className="rounded-xl border overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="bg-muted/40">
                    <tr className="text-left">
                        <th className="p-3 font-medium">Jenis mesin</th>
                        <th className="p-3 font-medium">Tarif per kg (Rp)</th>
                        <th className="p-3 font-medium">Status</th>
                        <th className="p-3 font-medium w-28">
                            <span className="sr-only">Aksi</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        const label = machineLabel(row.machineType);
                        const isActive =
                            row.status === 'ACTIVE' && row.ratePerKg > 0;
                        const isSaving = savingType === row.machineType;
                        return (
                            <tr key={row.machineType} className="border-t">
                                <td className="p-3 font-medium">{label}</td>
                                <td className="p-3">
                                    <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step="any"
                                        aria-label={`Tarif per kg ${label}`}
                                        value={drafts[row.machineType] ?? ''}
                                        onChange={(e) =>
                                            setDrafts((prev) => ({
                                                ...prev,
                                                [row.machineType]:
                                                    e.target.value,
                                            }))
                                        }
                                        className="max-w-[180px]"
                                    />
                                </td>
                                <td className="p-3">
                                    <span
                                        className={
                                            isActive
                                                ? 'text-green-600'
                                                : 'text-muted-foreground'
                                        }
                                    >
                                        {isActive ? 'Aktif' : 'Tidak aktif'}
                                    </span>
                                </td>
                                <td className="p-3">
                                    <Button
                                        size="sm"
                                        disabled={savingType !== null}
                                        onClick={() => save(row)}
                                    >
                                        {isSaving ? 'Menyimpan…' : 'Simpan'}
                                    </Button>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
