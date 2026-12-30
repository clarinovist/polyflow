'use client';

import { useId, type ReactNode } from 'react';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { RupiahInput } from '@/components/ui/rupiah-input';
import { Switch } from '@/components/ui/switch';
import {
    MAX_ATTENDANCE_BONUS_AMOUNT,
    MAX_OVERTIME_TOLERANCE_MINUTES,
    MAX_TOLERANCE_MINUTES,
    WEEKLY_PAYROLL_SECTION_LABELS,
    describePayWeek,
    type WeeklyPayrollPolicy,
} from '@/services/hrd/weekly-payroll-policy';
import { RuleChoice } from './RuleChoice';
import {
    BONUS_LEAVE_OPTIONS,
    BPJS_TIMING_OPTIONS,
    DAILY_WAGE_OPTIONS,
    MANUAL_OVERTIME_BASIS_OPTIONS,
    OVERTIME_OPTIONS,
    PIECE_WORK_OPTIONS,
    pieceWorkChoiceOf,
    pieceWorkRuleOf,
    roundingDirectionOptions,
    ROUNDING_KEY_BY_UNIT,
    ROUNDING_UNIT_BY_KEY,
    ROUNDING_UNIT_OPTIONS,
    SUNDAY_WORK_OPTIONS,
    WEEK_START_OPTIONS,
} from './rule-options';

const CARD_CLASS =
    'bg-background/40 backdrop-blur-xl border-white/10 shadow-xl border-0';
const NUMBER_INPUT_CLASS = 'max-w-[140px]';

export interface SectionProps<K extends keyof WeeklyPayrollPolicy> {
    value: WeeklyPayrollPolicy[K];
    onChange: (value: WeeklyPayrollPolicy[K]) => void;
    disabled: boolean;
}

export function RuleSection({
    title,
    description,
    children,
}: {
    title: string;
    description: string;
    children: ReactNode;
}) {
    return (
        <Card className={CARD_CLASS}>
            <CardHeader>
                <CardTitle className="text-base">{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">{children}</CardContent>
        </Card>
    );
}

export function PayWeekSection({
    value,
    onChange,
    disabled,
}: SectionProps<'weekStartDay'>) {
    const id = useId();
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.weekStartDay}
            description="Hari pertama minggu gajian. Rekap, slip, dan syarat premi hadir dihitung per minggu ini."
        >
            <div className="space-y-2">
                <Label htmlFor={id}>Minggu gajian dimulai hari</Label>
                <NativeSelect
                    id={id}
                    className="max-w-[220px]"
                    value={String(value)}
                    disabled={disabled}
                    onChange={(e) => onChange(Number(e.target.value))}
                >
                    {WEEK_START_OPTIONS.map((day) => (
                        <option key={day.value} value={day.value}>
                            {day.label}
                        </option>
                    ))}
                </NativeSelect>
                <p className="text-xs text-muted-foreground">
                    Satu minggu gajian: {describePayWeek(value)}.
                </p>
            </div>
        </RuleSection>
    );
}

export function DailyWageSection({
    value,
    onChange,
    disabled,
    toleranceMinutes,
    onToleranceMinutesChange,
}: SectionProps<'dailyWage'> & {
    toleranceMinutes: string;
    onToleranceMinutesChange: (text: string) => void;
}) {
    const id = useId();
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.dailyWage}
            description="Cara menghitung upah karyawan harian bila jam kerjanya kurang dari jam shift."
        >
            <RuleChoice
                legend="Cara hitung upah harian"
                value={value.mode}
                options={DAILY_WAGE_OPTIONS}
                onChange={(mode) => onChange({ ...value, mode })}
                disabled={disabled}
            />
            {value.mode === 'TOLERANCE' && (
                <div className="space-y-2 pl-7">
                    <Label htmlFor={id}>Toleransi upah harian (menit)</Label>
                    <Input
                        id={id}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_TOLERANCE_MINUTES}
                        className={NUMBER_INPUT_CLASS}
                        value={toleranceMinutes}
                        disabled={disabled}
                        onChange={(e) =>
                            onToleranceMinutesChange(e.target.value)
                        }
                    />
                    <p className="text-xs text-muted-foreground">
                        Kekurangan jam sampai sekian menit tetap dibayar penuh.
                    </p>
                </div>
            )}
            <p className="text-xs text-muted-foreground">
                Hari tanpa absen pulang tetap Rp0 sampai absennya dilengkapi.
                Shift kedua di hari yang sama selalu dihitung sesuai jam
                kerjanya.
            </p>
        </RuleSection>
    );
}

export function OvertimeSection({
    value,
    onChange,
    disabled,
    toleranceMinutes,
    onToleranceMinutesChange,
}: SectionProps<'overtime'> & {
    toleranceMinutes: string;
    onToleranceMinutesChange: (text: string) => void;
}) {
    const toleranceId = useId();
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.overtime}
            description="Sumber upah lembur karyawan harian, dan cara menghitung jam lembur dari absensi."
        >
            <RuleChoice
                legend="Sumber upah lembur"
                value={value.source}
                options={OVERTIME_OPTIONS}
                onChange={(source) => onChange({ ...value, source })}
                disabled={disabled}
            />
            {value.source === 'MANUAL' && (
                <div className="space-y-2 pl-7">
                    <p className="text-sm font-medium">
                        Jam lembur yang dibayar
                    </p>
                    <RuleChoice
                        legend="Jam lembur yang dibayar"
                        value={value.manualBasis}
                        options={MANUAL_OVERTIME_BASIS_OPTIONS}
                        onChange={(manualBasis) =>
                            onChange({ ...value, manualBasis })
                        }
                        disabled={disabled}
                    />
                </div>
            )}
            <div className="space-y-2">
                <Label htmlFor={toleranceId}>Toleransi lembur (menit)</Label>
                <Input
                    id={toleranceId}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_OVERTIME_TOLERANCE_MINUTES}
                    className={NUMBER_INPUT_CLASS}
                    value={toleranceMinutes}
                    disabled={disabled}
                    onChange={(e) => onToleranceMinutesChange(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                    Mis. 15: lembur 15 menit tidak dihitung, 16 menit dihitung
                    penuh 16 menit. 0 = semua kelebihan jam dihitung.
                </p>
            </div>
            <SwitchRow
                label="Datang lebih awal dihitung lembur"
                hint="Aktif: menit sebelum jam mulai shift ikut dihitung lembur. Mati: menit sebelum jam mulai shift tidak dihitung lembur."
                checked={value.earlyArrivalCountsAsOvertime}
                onChange={(earlyArrivalCountsAsOvertime) =>
                    onChange({ ...value, earlyArrivalCountsAsOvertime })
                }
                disabled={disabled}
            />
            <p className="text-xs text-muted-foreground">
                Berlaku untuk kolom lembur di rekap absensi, export, dasbor, dan
                upah lembur. Jam masuk/pulang yang tercatat tidak diubah.
            </p>
        </RuleSection>
    );
}

export function SundayWorkSection({
    value,
    onChange,
    disabled,
    defaultStartDate,
}: SectionProps<'sundayWork'> & {
    /** Isi awal tanggal mulai saat 2x pertama kali dipilih. */
    defaultStartDate: string;
}) {
    const id = useId();
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.sundayWork}
            description="Upah karyawan harian yang masuk di hari Minggu."
        >
            <RuleChoice
                legend="Upah kerja hari Minggu"
                value={value.mode}
                options={SUNDAY_WORK_OPTIONS}
                onChange={(mode) =>
                    onChange({
                        mode,
                        effectiveFrom: value.effectiveFrom ?? defaultStartDate,
                    })
                }
                disabled={disabled}
            />
            {value.mode === 'DOUBLE' && (
                <div className="space-y-2 pl-7">
                    <Label htmlFor={id}>Mulai berlaku tanggal</Label>
                    <Input
                        id={id}
                        type="date"
                        className="max-w-[200px]"
                        value={value.effectiveFrom ?? ''}
                        disabled={disabled}
                        onChange={(e) =>
                            onChange({
                                ...value,
                                effectiveFrom: e.target.value || null,
                            })
                        }
                    />
                    <p className="text-xs text-muted-foreground">
                        Berlaku untuk hari Minggu sejak tanggal ini, hanya
                        karyawan harian. Lembur tidak dikali dua. Sif yang mulai
                        Sabtu malam dihitung hari Sabtu.
                    </p>
                </div>
            )}
        </RuleSection>
    );
}

function SwitchRow({
    label,
    hint,
    checked,
    onChange,
    disabled,
}: {
    label: string;
    hint?: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled: boolean;
}) {
    const id = useId();
    return (
        <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
                <Label htmlFor={id}>{label}</Label>
                {hint && (
                    <p className="text-xs text-muted-foreground">{hint}</p>
                )}
            </div>
            <Switch
                id={id}
                checked={checked}
                onCheckedChange={onChange}
                disabled={disabled}
            />
        </div>
    );
}

export function AttendanceBonusSection({
    value,
    onChange,
    disabled,
    minDaysPresent,
    onMinDaysPresentChange,
    lateGraceMinutes,
}: SectionProps<'attendanceBonus'> & {
    minDaysPresent: string;
    onMinDaysPresentChange: (text: string) => void;
    lateGraceMinutes: number;
}) {
    const amountId = useId();
    const daysId = useId();
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.attendanceBonus}
            description="Tambahan mingguan untuk karyawan yang jumlah hari hadirnya mencapai minimal yang ditentukan di sini. Hanya untuk karyawan yang dicentang di daftar penerima di bawah."
        >
            <SwitchRow
                label="Aktifkan premi hadir"
                checked={value.enabled}
                onChange={(enabled) => onChange({ ...value, enabled })}
                disabled={disabled}
            />
            {value.enabled && (
                <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor={amountId}>
                                Nominal standar per minggu (Rp)
                            </Label>
                            <RupiahInput
                                id={amountId}
                                className="max-w-[200px]"
                                value={value.defaultAmount}
                                disabled={disabled}
                                onValueChange={(amount) =>
                                    onChange({
                                        ...value,
                                        defaultAmount: clampAmount(amount),
                                    })
                                }
                            />
                            <p className="text-xs text-muted-foreground">
                                Dipakai untuk penerima tanpa nominal khusus.
                            </p>
                            {value.defaultAmount === 0 && (
                                <p className="text-xs text-amber-700">
                                    Nominal standar masih Rp 0: hanya penerima
                                    dengan nominal khusus yang mendapat premi.
                                </p>
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor={daysId}>
                                Minimal hari hadir dalam seminggu
                            </Label>
                            <Input
                                id={daysId}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={7}
                                className={NUMBER_INPUT_CLASS}
                                value={minDaysPresent}
                                disabled={disabled}
                                onChange={(e) =>
                                    onMinDaysPresentChange(e.target.value)
                                }
                            />
                            <p className="text-xs text-muted-foreground">
                                Contoh: 6 untuk kerja enam hari seminggu.
                            </p>
                        </div>
                    </div>
                    <div className="space-y-2">
                        <p className="text-sm font-medium">Hari izin</p>
                        <RuleChoice
                            legend="Hari izin untuk syarat premi hadir"
                            value={value.leaveRule}
                            options={BONUS_LEAVE_OPTIONS}
                            onChange={(leaveRule) =>
                                onChange({ ...value, leaveRule })
                            }
                            disabled={disabled}
                        />
                    </div>
                    <SwitchRow
                        label="Telat menghanguskan premi"
                        hint={
                            'Telat = absen masuk melewati jam mulai shift lebih dari ' +
                            lateGraceMinutes +
                            ' menit. Angka ini adalah Toleransi telat (menit) di pengaturan absensi.'
                        }
                        checked={value.lateForfeits}
                        onChange={(lateForfeits) =>
                            onChange({ ...value, lateForfeits })
                        }
                        disabled={disabled}
                    />
                    <SwitchRow
                        label="Libur perusahaan dihitung hadir"
                        hint="Aktif: hari libur dari perusahaan ikut dihitung untuk minimal hari hadir, asal minggu itu ada minimal satu hari masuk. Libur yang jatuh di hari Minggu tidak dihitung."
                        checked={value.holidayCountsAsPresent}
                        onChange={(holidayCountsAsPresent) =>
                            onChange({ ...value, holidayCountsAsPresent })
                        }
                        disabled={disabled}
                    />
                </div>
            )}
        </RuleSection>
    );
}

function clampAmount(amount: number | null): number {
    if (amount === null || !Number.isFinite(amount) || amount < 0) return 0;
    return Math.min(Math.round(amount), MAX_ATTENDANCE_BONUS_AMOUNT);
}

export function BpjsSection({
    value,
    onChange,
    disabled,
}: SectionProps<'bpjs'>) {
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.bpjs}
            description="Kapan iuran BPJS karyawan harian dan borongan dipotong dari gaji mingguan."
        >
            <RuleChoice
                legend="Waktu potong BPJS"
                value={value.timing}
                options={BPJS_TIMING_OPTIONS}
                onChange={(timing) => onChange({ timing })}
                disabled={disabled}
            />
        </RuleSection>
    );
}

export function PieceWorkSection({
    value,
    onChange,
    disabled,
}: SectionProps<'pieceWork'>) {
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.pieceWork}
            description="Apakah upah borongan harus ada absensi hadir di tanggal produksi. Hasil produksi tanpa tarif tetap tidak dibayar."
        >
            <RuleChoice
                legend="Syarat absensi upah borongan"
                value={pieceWorkChoiceOf(value)}
                options={PIECE_WORK_OPTIONS}
                onChange={(choice) => onChange(pieceWorkRuleOf(choice))}
                disabled={disabled}
            />
        </RuleSection>
    );
}

export function RoundingSection({
    value,
    onChange,
    disabled,
}: SectionProps<'rounding'>) {
    return (
        <RuleSection
            title={WEEKLY_PAYROLL_SECTION_LABELS.rounding}
            description="Total gaji (upah ditambah premi hadir) dibulatkan sebelum dikurangi potongan."
        >
            <RuleChoice
                legend="Kelipatan pembulatan"
                value={ROUNDING_KEY_BY_UNIT[value.unit]}
                options={ROUNDING_UNIT_OPTIONS}
                onChange={(key) =>
                    onChange({ ...value, unit: ROUNDING_UNIT_BY_KEY[key] })
                }
                disabled={disabled}
            />
            {value.unit !== 0 && (
                <div className="space-y-2">
                    <p className="text-sm font-medium">Arah pembulatan</p>
                    <RuleChoice
                        legend="Arah pembulatan"
                        value={value.direction}
                        options={roundingDirectionOptions(value.unit)}
                        onChange={(direction) =>
                            onChange({ ...value, direction })
                        }
                        disabled={disabled}
                    />
                </div>
            )}
        </RuleSection>
    );
}
