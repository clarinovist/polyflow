'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { saveWeeklyPayrollRules } from '@/actions/hrd/payroll-rules';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    describeWeeklyPayrollPolicy,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import {
    AttendanceBonusSection,
    BpjsSection,
    DailyWageSection,
    OvertimeSection,
    PayWeekSection,
    PieceWorkSection,
    RoundingSection,
} from './rule-sections';
import {
    describeRetroactiveChanges,
    isDraftChanged,
    policyFromDraft,
    toDraft,
    type RulesDraft,
} from './rules-draft';

interface WeeklyPayrollRulesFormProps {
    initialPolicy: WeeklyPayrollPolicy;
    /** false = hanya melihat (mis. peran keuangan). */
    canEdit: boolean;
    /** Toleransi telat absensi, untuk penjelasan aturan "telat". */
    lateGraceMinutes: number;
    /**
     * true = sebagian aturan tersimpan tidak terbaca dan sedang memakai bawaan.
     * Tombol simpan aktif walau tidak ada yang diubah, supaya pilihan yang tampil
     * bisa disimpan ulang untuk memperbaiki data tersimpan.
     */
    needsResave?: boolean;
}

const CARD_CLASS =
    'bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0';
const RETROACTIVE_CONFIRM_QUESTION =
    'Periksa minggu peralihan secara manual. Lanjutkan menyimpan?';

export function WeeklyPayrollRulesForm({
    initialPolicy,
    canEdit,
    lateGraceMinutes,
    needsResave = false,
}: WeeklyPayrollRulesFormProps) {
    const [saved, setSaved] = useState(initialPolicy);
    const [isRepairPending, setRepairPending] = useState(needsResave);
    const [draft, setDraft] = useState<RulesDraft>(() =>
        toDraft(initialPolicy),
    );
    const [isSaving, startTransition] = useTransition();

    const disabled = !canEdit || isSaving;
    const isChanged = isDraftChanged(draft, saved);
    const canSave = isChanged || isRepairPending;
    const preview = policyFromDraft(draft);

    const setSection = <K extends keyof WeeklyPayrollPolicy>(
        key: K,
        value: WeeklyPayrollPolicy[K],
    ) =>
        setDraft((prev) => ({
            ...prev,
            policy: { ...prev.policy, [key]: value },
        }));

    const save = () => {
        if (!preview.ok) {
            toast.error(preview.error);
            return;
        }
        const warnings = describeRetroactiveChanges(saved, preview.policy);
        const isConfirmed =
            warnings.length === 0 ||
            window.confirm(
                [...warnings, RETROACTIVE_CONFIRM_QUESTION].join('\n\n'),
            );
        if (!isConfirmed) return;
        startTransition(async () => {
            const res = await saveWeeklyPayrollRules(preview.policy);
            if (res.success && res.data) {
                setSaved(res.data.policy);
                setDraft(toDraft(res.data.policy));
                setRepairPending(false);
                toast.success('Aturan gaji mingguan disimpan');
            } else {
                toast.error(
                    (!res.success && res.error) ||
                        'Gagal menyimpan aturan gaji mingguan',
                );
            }
        });
    };

    return (
        <div className="space-y-6">
            <PayWeekSection
                value={draft.policy.weekStartDay}
                onChange={(value) => setSection('weekStartDay', value)}
                disabled={disabled}
            />
            <DailyWageSection
                value={draft.policy.dailyWage}
                onChange={(value) => setSection('dailyWage', value)}
                disabled={disabled}
                toleranceMinutes={draft.toleranceMinutes}
                onToleranceMinutesChange={(toleranceMinutes) =>
                    setDraft((prev) => ({ ...prev, toleranceMinutes }))
                }
            />
            <OvertimeSection
                value={draft.policy.overtime}
                onChange={(value) => setSection('overtime', value)}
                disabled={disabled}
                toleranceMinutes={draft.overtimeToleranceMinutes}
                onToleranceMinutesChange={(overtimeToleranceMinutes) =>
                    setDraft((prev) => ({ ...prev, overtimeToleranceMinutes }))
                }
            />
            <PieceWorkSection
                value={draft.policy.pieceWork}
                onChange={(value) => setSection('pieceWork', value)}
                disabled={disabled}
            />
            <AttendanceBonusSection
                value={draft.policy.attendanceBonus}
                onChange={(value) => setSection('attendanceBonus', value)}
                disabled={disabled}
                minDaysPresent={draft.minDaysPresent}
                onMinDaysPresentChange={(minDaysPresent) =>
                    setDraft((prev) => ({ ...prev, minDaysPresent }))
                }
                lateGraceMinutes={lateGraceMinutes}
            />
            <BpjsSection
                value={draft.policy.bpjs}
                onChange={(value) => setSection('bpjs', value)}
                disabled={disabled}
            />
            <RoundingSection
                value={draft.policy.rounding}
                onChange={(value) => setSection('rounding', value)}
                disabled={disabled}
            />

            <Card className={CARD_CLASS}>
                <CardHeader>
                    <CardTitle className="text-base">
                        Ringkasan pilihan
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <ul
                        aria-label="Ringkasan pilihan"
                        className="list-disc space-y-1 pl-5 text-sm"
                    >
                        {describeWeeklyPayrollPolicy(
                            preview.ok ? preview.policy : draft.policy,
                        ).map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                        Aturan berlaku untuk karyawan harian dan borongan, dan
                        langsung dipakai di semua rekap gaji mingguan yang
                        dibuka, termasuk minggu yang sudah lewat. Unduh atau
                        cetak rekap minggu berjalan sebelum mengubah aturan.
                        Bila hari awal minggu diubah, hari yang sudah dibayar di
                        minggu lama bisa muncul lagi di minggu baru: periksa
                        minggu peralihan secara manual. Waktu potong BPJS
                        sebaiknya diubah di awal bulan.
                    </p>
                    {canEdit ? (
                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                onClick={save}
                                disabled={disabled || !canSave}
                            >
                                {isSaving ? 'Menyimpan…' : 'Simpan aturan'}
                            </Button>
                            <Button
                                variant="outline"
                                onClick={() => setDraft(toDraft(saved))}
                                disabled={disabled || !isChanged}
                            >
                                Batalkan perubahan
                            </Button>
                            {canSave && (
                                <span
                                    role="status"
                                    className="text-xs text-amber-700"
                                >
                                    {isChanged
                                        ? 'Ada perubahan yang belum disimpan'
                                        : 'Simpan untuk memperbaiki aturan yang tidak terbaca'}
                                </span>
                            )}
                        </div>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            Anda hanya dapat melihat aturan. Perubahan dilakukan
                            oleh admin atau HRD.
                        </p>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
