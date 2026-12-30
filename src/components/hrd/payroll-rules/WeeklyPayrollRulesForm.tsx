'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { saveWeeklyPayrollRules } from '@/actions/hrd/payroll-rules';
import { Button } from '@/components/ui/button';
import { StickySaveBar } from '@/components/shared/StickySaveBar';
import { UnsavedChangesDialog } from '@/components/shared/UnsavedChangesDialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUnsavedChanges } from '@/hooks/use-unsaved-changes';
import {
    describeWeeklyPayrollPolicy,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import { CutoffSection } from './CutoffSection';
import {
    RetroactiveConfirmDialog,
    type RetroactivePrompt,
} from './RetroactiveConfirmDialog';
import {
    AttendanceBonusSection,
    BpjsSection,
    DailyWageSection,
    OvertimeSection,
    PayWeekSection,
    PieceWorkSection,
    RoundingSection,
    SundayWorkSection,
} from './rule-sections';
import {
    currentPayWeekStart,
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
const REPAIR_STATUS = 'Simpan untuk memperbaiki aturan yang tidak terbaca';
const DIRTY_STATUS = 'Ada perubahan yang belum disimpan';
const SAVED_STATUS = 'Semua perubahan tersimpan';

interface PendingSave {
    policy: WeeklyPayrollPolicy;
    prompt: RetroactivePrompt;
}

function statusOf(isChanged: boolean, isRepairPending: boolean): string {
    if (isChanged) return DIRTY_STATUS;
    return isRepairPending ? REPAIR_STATUS : SAVED_STATUS;
}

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
    const [pendingSave, setPendingSave] = useState<PendingSave | null>(null);
    const [isSaving, startTransition] = useTransition();

    const disabled = !canEdit || isSaving;
    const isChanged = isDraftChanged(draft, saved);
    const canSave = isChanged || isRepairPending;
    const preview = policyFromDraft(draft);
    const unsaved = useUnsavedChanges(canEdit && isChanged);

    const setSection = <K extends keyof WeeklyPayrollPolicy>(
        key: K,
        value: WeeklyPayrollPolicy[K],
    ) =>
        setDraft((prev) => ({
            ...prev,
            policy: { ...prev.policy, [key]: value },
        }));

    const persist = (policy: WeeklyPayrollPolicy) => {
        startTransition(async () => {
            const res = await saveWeeklyPayrollRules(policy);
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

    const save = () => {
        if (!preview.ok) {
            toast.error(preview.error);
            return;
        }
        const lines = describeRetroactiveChanges(saved, preview.policy);
        if (lines.length === 0) {
            persist(preview.policy);
            return;
        }
        setPendingSave({
            policy: preview.policy,
            prompt: {
                lines,
                isWeekStartChanged:
                    saved.weekStartDay !== preview.policy.weekStartDay,
            },
        });
    };

    const confirmSave = () => {
        if (!pendingSave) return;
        setPendingSave(null);
        persist(pendingSave.policy);
    };

    return (
        <div className="space-y-6">
            <PayWeekSection
                value={draft.policy.weekStartDay}
                onChange={(value) => setSection('weekStartDay', value)}
                disabled={disabled}
            />
            <CutoffSection
                policy={draft.policy}
                onChange={(cutoffs) => setSection('cutoffs', cutoffs)}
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
            <SundayWorkSection
                value={draft.policy.sundayWork}
                onChange={(value) => setSection('sundayWork', value)}
                disabled={disabled}
                defaultStartDate={currentPayWeekStart(draft.policy)}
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
                    <div
                        role="note"
                        className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                        <p className="font-medium">
                            Aturan berlaku juga ke minggu yang sudah lewat
                        </p>
                        <p>
                            Aturan berlaku untuk karyawan harian dan borongan,
                            dan langsung dipakai di semua rekap gaji mingguan
                            yang dibuka, termasuk minggu yang sudah lewat. Unduh
                            atau cetak rekap minggu berjalan sebelum mengubah
                            aturan. Waktu potong BPJS sebaiknya diubah di awal
                            bulan. Khusus upah 2x hari Minggu, berlakunya sejak
                            tanggal mulai yang dipilih.
                        </p>
                    </div>
                    {!canEdit && (
                        <p className="text-sm text-muted-foreground">
                            Anda hanya dapat melihat aturan. Perubahan dilakukan
                            oleh admin atau HRD.
                        </p>
                    )}
                </CardContent>
            </Card>

            {canEdit && (
                <StickySaveBar
                    status={statusOf(isChanged, isRepairPending)}
                    isHighlighted={canSave}
                >
                    <Button
                        variant="outline"
                        onClick={() => setDraft(toDraft(saved))}
                        disabled={disabled || !isChanged}
                    >
                        Batalkan perubahan
                    </Button>
                    <Button onClick={save} disabled={disabled || !canSave}>
                        {isSaving ? 'Menyimpan…' : 'Simpan aturan'}
                    </Button>
                </StickySaveBar>
            )}

            <RetroactiveConfirmDialog
                prompt={pendingSave?.prompt ?? null}
                onCancel={() => setPendingSave(null)}
                onConfirm={confirmSave}
            />
            <UnsavedChangesDialog
                prompt={unsaved.prompt}
                onCancel={unsaved.cancel}
                onConfirm={unsaved.confirm}
            />
        </div>
    );
}
