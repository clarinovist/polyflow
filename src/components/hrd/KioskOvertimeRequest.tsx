'use client';

import { useState } from 'react';
import { Clock4, Loader2 } from 'lucide-react';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { kioskRequestOvertime } from '@/actions/admin/kiosk-overtime';
import { kioskButton } from '@/components/kiosk/ui/kiosk-button';
import { KioskPill } from '@/components/kiosk/ui/KioskPill';
import { KioskSegmented } from '@/components/kiosk/ui/KioskSegmented';
import {
    OVERTIME_DAY_OPTIONS,
    OVERTIME_HOUR_OPTIONS,
    OVERTIME_NOTE_MAX_LENGTH,
    formatOvertimeDate,
    formatOvertimeHours,
    resolveOvertimeDay,
    resolveOvertimeHours,
    type OvertimeDay,
    type OvertimeHourChoice,
} from '@/lib/hrd/overtime-presets';
import { toBusinessDateString } from '@/lib/utils/timezone';

type HourChoice = OvertimeHourChoice | 'NONE';

const FALLBACK_ERROR = 'Gagal mengirim pengajuan lembur. Coba lagi.';
const LABEL_CLASS = 'text-base font-semibold text-muted-foreground';

interface Props {
    employee: { name: string; code: string } | null;
    pin: string;
    disabled?: boolean;
    onSubmitted: (result: { employeeName: string; hours: number }) => void;
}

export function KioskOvertimeRequest({
    employee,
    pin,
    disabled = false,
    onSubmitted,
}: Props) {
    const [open, setOpen] = useState(false);
    const [day, setDay] = useState<OvertimeDay>('TODAY');
    const [hourChoice, setHourChoice] = useState<HourChoice>('NONE');
    const [otherHours, setOtherHours] = useState('');
    const [note, setNote] = useState('');
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const todayWib = toBusinessDateString(new Date());
    const workDate = resolveOvertimeDay(day, todayWib);
    const hours = resolveOvertimeHours(
        hourChoice === 'NONE' ? null : hourChoice,
        otherHours,
    );
    const canSubmit = !pending && hours !== null;
    const canOpen = !!employee && pin.trim() !== '' && !disabled;

    const reset = () => {
        setDay('TODAY');
        setHourChoice('NONE');
        setOtherHours('');
        setNote('');
        setPending(false);
        setError(null);
    };

    const handleOpenChange = (next: boolean) => {
        if (next) reset();
        setOpen(next);
    };

    const submit = async () => {
        if (!canSubmit || !employee || hours === null) return;
        setPending(true);
        setError(null);
        try {
            const result = await kioskRequestOvertime(employee.code, pin, {
                workDate,
                hours,
                note: note.trim() || undefined,
            });
            if (!result.success || !result.data) {
                setError(result.error || FALLBACK_ERROR);
                return;
            }
            setOpen(false);
            onSubmitted({
                employeeName: employee.name,
                hours: result.data.hours,
            });
        } catch {
            setError(FALLBACK_ERROR);
        } finally {
            setPending(false);
        }
    };

    return (
        <div className="grid gap-3">
            <Dialog open={open} onOpenChange={handleOpenChange}>
                <DialogTrigger asChild>
                    <button
                        type="button"
                        className={kioskButton({
                            tone: 'info',
                            size: 'lg',
                            className: 'w-full',
                        })}
                        disabled={!canOpen}
                    >
                        <Clock4 aria-hidden="true" />
                        Ajukan Lembur
                    </button>
                </DialogTrigger>
                <DialogContent mobileSheet showCloseButton={false}>
                    <DialogHeader>
                        <DialogTitle className="text-2xl font-extrabold">
                            Ajukan Lembur
                        </DialogTitle>
                        <DialogDescription className="text-base">
                            Pengajuan dikirim ke HRD untuk diperiksa. Besar
                            lembur yang dibayar mengikuti aturan lembur
                            perusahaan.
                        </DialogDescription>
                        <div className="flex flex-wrap items-center justify-center gap-2 text-lg sm:justify-start">
                            <span className="text-muted-foreground">Untuk</span>
                            <KioskPill tone="neutral">
                                {employee?.name}
                            </KioskPill>
                        </div>
                    </DialogHeader>

                    <div className="grid gap-2">
                        <p className={LABEL_CLASS}>Tanggal lembur</p>
                        <KioskSegmented
                            label="Tanggal lembur"
                            options={OVERTIME_DAY_OPTIONS}
                            value={day}
                            onChange={setDay}
                        />
                        <p className="text-base text-muted-foreground">
                            {formatOvertimeDate(workDate)}
                        </p>
                    </div>

                    <div className="grid gap-2">
                        <p className={LABEL_CLASS}>Berapa jam?</p>
                        <KioskSegmented<HourChoice>
                            label="Berapa jam?"
                            options={OVERTIME_HOUR_OPTIONS}
                            value={hourChoice}
                            onChange={setHourChoice}
                        />
                        {hourChoice === 'OTHER' && (
                            <>
                                <label
                                    htmlFor="kiosk-overtime-hours"
                                    className="sr-only"
                                >
                                    Jumlah jam lembur
                                </label>
                                <Input
                                    id="kiosk-overtime-hours"
                                    inputMode="decimal"
                                    value={otherHours}
                                    placeholder="Contoh: 1,5"
                                    onChange={(e) =>
                                        setOtherHours(e.target.value)
                                    }
                                    className="h-14 text-lg"
                                />
                                {otherHours.trim() !== '' && hours === null && (
                                    <p className="text-base text-kiosk-stop-ink">
                                        Isi 0,5 sampai 12 jam, kelipatan
                                        setengah jam.
                                    </p>
                                )}
                            </>
                        )}
                        {hours !== null && (
                            <p className="text-base text-muted-foreground">
                                {formatOvertimeHours(hours)}
                            </p>
                        )}
                    </div>

                    <div className="grid gap-2">
                        <label
                            htmlFor="kiosk-overtime-note"
                            className={LABEL_CLASS}
                        >
                            Keterangan
                        </label>
                        <Input
                            id="kiosk-overtime-note"
                            value={note}
                            maxLength={OVERTIME_NOTE_MAX_LENGTH}
                            placeholder="Pekerjaan lembur (boleh kosong)"
                            onChange={(e) => setNote(e.target.value)}
                            className="h-14 text-lg"
                        />
                    </div>

                    {error && (
                        <p
                            role="alert"
                            className="rounded-xl bg-kiosk-stop-soft p-3 text-base font-semibold text-kiosk-stop-ink"
                        >
                            {error}
                        </p>
                    )}

                    <DialogFooter>
                        <button
                            type="button"
                            className={kioskButton({
                                tone: 'neutral',
                                size: 'lg',
                            })}
                            onClick={() => setOpen(false)}
                        >
                            Batal
                        </button>
                        <button
                            type="button"
                            className={kioskButton({ tone: 'go', size: 'lg' })}
                            onClick={() => void submit()}
                            disabled={!canSubmit}
                        >
                            {pending && (
                                <Loader2
                                    aria-hidden="true"
                                    className="animate-spin"
                                />
                            )}
                            Kirim Pengajuan
                        </button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
