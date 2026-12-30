'use client';

import { useId, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
    MAX_CUTOFFS,
    MAX_PERIOD_DAYS,
    type CutoffBpjsMode,
    type PayCutoff,
} from '@/services/hrd/pay-period';
import {
    WEEKLY_PAYROLL_SECTION_LABELS,
    formatPolicyDate,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import {
    EMPTY_CUTOFF_DRAFT,
    cutoffFromDraft,
    describeCutoffPeriods,
    type CutoffDraft,
} from './cutoff-draft';
import { RuleSection } from './rule-sections';

const BPJS_LABELS: Record<CutoffBpjsMode, string> = {
    THIS_PERIOD: 'Tetap dipotong di periode ini',
    NEXT_PERIOD: 'Dipindah ke periode berikutnya',
};

interface CutoffSectionProps {
    policy: WeeklyPayrollPolicy;
    onChange: (cutoffs: PayCutoff[]) => void;
    disabled: boolean;
}

function minDaysText(value: number | null): string {
    return value === null ? 'syarat biasa' : `minimal ${value} hari`;
}

function CutoffRow({
    cutoff,
    policy,
    onRemove,
    disabled,
}: {
    cutoff: PayCutoff;
    policy: WeeklyPayrollPolicy;
    onRemove: () => void;
    disabled: boolean;
}) {
    const label = formatPolicyDate(cutoff.cutoffDate);
    const { current, next } = describeCutoffPeriods(cutoff, policy);
    return (
        <li className="flex items-start justify-between gap-4 rounded-md border p-3 text-sm">
            <div className="space-y-1">
                <p className="font-medium">Cut off {label}</p>
                <p className="text-muted-foreground">
                    Periode {current}, berikutnya {next}.
                </p>
                <p className="text-xs text-muted-foreground">
                    Premi hadir: {minDaysText(cutoff.minDaysPresent)}, periode
                    berikutnya {minDaysText(cutoff.nextMinDaysPresent)}. BPJS:{' '}
                    {BPJS_LABELS[cutoff.bpjs].toLowerCase()}.
                </p>
            </div>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Hapus cut off ${label}`}
                onClick={onRemove}
                disabled={disabled}
            >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
        </li>
    );
}

function CutoffForm({ policy, onChange, disabled }: CutoffSectionProps) {
    const id = useId();
    const [draft, setDraft] = useState<CutoffDraft>(EMPTY_CUTOFF_DRAFT);
    const [error, setError] = useState<string | null>(null);
    const result = cutoffFromDraft(draft, policy);
    const periods = result.ok
        ? describeCutoffPeriods(result.cutoff, policy)
        : null;
    const requiredDays = policy.attendanceBonus.minDaysPresent;
    const isBonusUnreachable =
        policy.attendanceBonus.enabled &&
        periods !== null &&
        draft.minDaysPresent.trim() === '' &&
        periods.currentDays < requiredDays;

    const change = (patch: Partial<CutoffDraft>) => {
        setDraft((prev) => ({ ...prev, ...patch }));
        setError(null);
    };
    const add = () => {
        if (!result.ok) {
            setError(result.error);
            return;
        }
        onChange([...policy.cutoffs, result.cutoff]);
        setDraft(EMPTY_CUTOFF_DRAFT);
        setError(null);
    };

    return (
        <div className="space-y-4 rounded-md border border-dashed p-4">
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor={`${id}-date`}>Tanggal cut off</Label>
                    <Input
                        id={`${id}-date`}
                        type="date"
                        value={draft.cutoffDate}
                        disabled={disabled}
                        onChange={(e) => change({ cutoffDate: e.target.value })}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={`${id}-bpjs`}>
                        Potongan BPJS minggu itu
                    </Label>
                    <NativeSelect
                        id={`${id}-bpjs`}
                        value={draft.bpjs}
                        disabled={disabled}
                        onChange={(e) =>
                            change({ bpjs: e.target.value as CutoffBpjsMode })
                        }
                    >
                        {Object.entries(BPJS_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                                {label}
                            </option>
                        ))}
                    </NativeSelect>
                </div>
                {policy.attendanceBonus.enabled && (
                    <>
                        <div className="space-y-2">
                            <Label htmlFor={`${id}-min`}>
                                Minimal hadir premi, periode ini
                            </Label>
                            <Input
                                id={`${id}-min`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={MAX_PERIOD_DAYS}
                                placeholder={`Ikut aturan biasa (${requiredDays})`}
                                value={draft.minDaysPresent}
                                disabled={disabled}
                                onChange={(e) =>
                                    change({ minDaysPresent: e.target.value })
                                }
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor={`${id}-next`}>
                                Minimal hadir premi, periode berikutnya
                            </Label>
                            <Input
                                id={`${id}-next`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={MAX_PERIOD_DAYS}
                                placeholder={`Ikut aturan biasa (${requiredDays})`}
                                value={draft.nextMinDaysPresent}
                                disabled={disabled}
                                onChange={(e) =>
                                    change({
                                        nextMinDaysPresent: e.target.value,
                                    })
                                }
                            />
                        </div>
                    </>
                )}
            </div>
            {periods && (
                <p className="text-sm">
                    Periode menjadi <strong>{periods.current}</strong> (
                    {periods.currentDays} hari), berikutnya{' '}
                    <strong>{periods.next}</strong> ({periods.nextDays} hari).
                </p>
            )}
            {isBonusUnreachable && (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                    Periode ini hanya {periods.currentDays} hari, sedangkan
                    syarat premi hadir {requiredDays} hari. Tanpa isian minimal
                    hadir, tidak ada yang menerima premi di periode ini.
                </p>
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            <Button
                type="button"
                variant="outline"
                onClick={add}
                disabled={disabled || policy.cutoffs.length >= MAX_CUTOFFS}
            >
                Tambahkan cut off
            </Button>
        </div>
    );
}

/** Memajukan cut off satu minggu gajian; minggu lain tetap 7 hari. */
export function CutoffSection({
    policy,
    onChange,
    disabled,
}: CutoffSectionProps) {
    const newestFirst = [...policy.cutoffs].sort((a, b) =>
        a.cutoffDate < b.cutoffDate ? 1 : -1,
    );
    return (
        <div id="cutoff-khusus" className="scroll-mt-20">
            <RuleSection
                title={WEEKLY_PAYROLL_SECTION_LABELS.cutoffs}
                description="Memajukan cut off untuk satu minggu saja, misalnya karena gajian dimajukan. Hari sesudah cut off ikut periode berikutnya, lalu minggu gajian kembali seperti biasa."
            >
                {newestFirst.length > 0 && (
                    <ul
                        aria-label="Daftar cut off khusus"
                        className="space-y-2"
                    >
                        {newestFirst.map((cutoff) => (
                            <CutoffRow
                                key={cutoff.cutoffDate}
                                cutoff={cutoff}
                                policy={policy}
                                disabled={disabled}
                                onRemove={() =>
                                    onChange(
                                        policy.cutoffs.filter(
                                            (c) =>
                                                c.cutoffDate !==
                                                cutoff.cutoffDate,
                                        ),
                                    )
                                }
                            />
                        ))}
                    </ul>
                )}
                <CutoffForm
                    policy={policy}
                    onChange={onChange}
                    disabled={disabled}
                />
                <p className="text-xs text-muted-foreground">
                    Setelah ditambahkan, tekan Simpan aturan supaya berlaku.
                </p>
            </RuleSection>
        </div>
    );
}
