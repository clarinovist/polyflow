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
    tierThresholdKg: number | null;
    upperRatePerKg: number | null;
};

/** Semua kolom disimpan sebagai teks supaya mengosongkan kolom tidak langsung jadi 0. */
type RateDraft = { rate: string; threshold: string; upper: string };
type DraftField = keyof RateDraft;
type TierRates = {
    tierThresholdKg: number | null;
    upperRatePerKg: number | null;
};

const EMPTY_DRAFT: RateDraft = { rate: '', threshold: '', upper: '' };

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

function optionalText(value: number | null): string {
    return value == null ? '' : String(value);
}

function toDraft(row: RateRow): RateDraft {
    return {
        rate: String(row.ratePerKg),
        threshold: optionalText(row.tierThresholdKg),
        upper: optionalText(row.upperRatePerKg),
    };
}

function parseRate(draft: string): number | null {
    const value = Number(draft.trim().replace(',', '.'));
    return draft.trim() !== '' && Number.isFinite(value) && value >= 0
        ? value
        : null;
}

/** Kedua kolom kosong = tarif flat. Kedua kolom angka > 0 = bertingkat. Selain itu tidak valid. */
function parseTier(draft: RateDraft): TierRates | null {
    if (draft.threshold.trim() === '' && draft.upper.trim() === '') {
        return { tierThresholdKg: null, upperRatePerKg: null };
    }
    const threshold = parseRate(draft.threshold);
    const upper = parseRate(draft.upper);
    if (!threshold || !upper) return null;
    return { tierThresholdKg: threshold, upperRatePerKg: upper };
}

export function PieceRateTable({ initialRows }: { initialRows: RateRow[] }) {
    const [rows, setRows] = useState(initialRows);
    const [drafts, setDrafts] = useState<Record<string, RateDraft>>(() =>
        Object.fromEntries(initialRows.map((r) => [r.machineType, toDraft(r)])),
    );
    const [savingType, setSavingType] = useState<MachineType | null>(null);
    const [, startTransition] = useTransition();

    const updateDraft = (
        type: MachineType,
        field: DraftField,
        value: string,
    ) => {
        setDrafts((prev) => ({
            ...prev,
            [type]: { ...(prev[type] ?? EMPTY_DRAFT), [field]: value },
        }));
    };

    const save = (row: RateRow) => {
        const draft = drafts[row.machineType] ?? EMPTY_DRAFT;
        const ratePerKg = parseRate(draft.rate);
        if (ratePerKg === null) {
            toast.error('Isi tarif dengan angka 0 atau lebih');
            return;
        }
        const tier = parseTier(draft);
        if (!tier) {
            toast.error(
                'Batas kg dan tarif mulai batas harus diisi berdua dengan angka lebih dari 0, atau dikosongkan untuk tarif flat',
            );
            return;
        }
        setSavingType(row.machineType);
        startTransition(async () => {
            try {
                const res = await upsertProcessPieceRate({
                    machineType: row.machineType,
                    ratePerKg,
                    status: ratePerKg > 0 ? 'ACTIVE' : 'INACTIVE',
                    ...tier,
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
                        <th className="p-3 font-medium">
                            Tarif di bawah batas (Rp/kg)
                        </th>
                        <th className="p-3 font-medium">Batas kg per hari</th>
                        <th className="p-3 font-medium">
                            Tarif mulai batas (Rp/kg)
                        </th>
                        <th className="p-3 font-medium">Status</th>
                        <th className="p-3 font-medium w-28">
                            <span className="sr-only">Aksi</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        const label = machineLabel(row.machineType);
                        const draft = drafts[row.machineType] ?? EMPTY_DRAFT;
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
                                        aria-label={`Tarif di bawah batas ${label}`}
                                        value={draft.rate}
                                        onChange={(e) =>
                                            updateDraft(
                                                row.machineType,
                                                'rate',
                                                e.target.value,
                                            )
                                        }
                                        className="max-w-[180px]"
                                    />
                                </td>
                                <td className="p-3">
                                    <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step="any"
                                        aria-label={`Batas kg ${label}`}
                                        value={draft.threshold}
                                        onChange={(e) =>
                                            updateDraft(
                                                row.machineType,
                                                'threshold',
                                                e.target.value,
                                            )
                                        }
                                        className="max-w-[140px]"
                                    />
                                </td>
                                <td className="p-3">
                                    <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step="any"
                                        aria-label={`Tarif mulai batas ${label}`}
                                        value={draft.upper}
                                        onChange={(e) =>
                                            updateDraft(
                                                row.machineType,
                                                'upper',
                                                e.target.value,
                                            )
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
