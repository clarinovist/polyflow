'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Clock4, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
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
import { Label } from '@/components/ui/label';
import { createMyOvertimeRequest } from '@/actions/employee/overtime';
import {
    OVERTIME_DAY_OPTIONS,
    OVERTIME_HOUR_OPTIONS,
    OVERTIME_NOTE_MAX_LENGTH,
    formatOvertimeDate,
    resolveOvertimeDay,
    resolveOvertimeHours,
    type OvertimeDay,
    type OvertimeHourChoice,
} from '@/lib/hrd/overtime-presets';
import { toBusinessDateString } from '@/lib/utils/timezone';

interface ChipProps<T extends string> {
    options: ReadonlyArray<{ value: T; label: string }>;
    selected: T | null;
    onSelect: (value: T) => void;
}

function ChipGroup<T extends string>({
    options,
    selected,
    onSelect,
}: ChipProps<T>) {
    return (
        <div className="flex flex-wrap gap-2">
            {options.map((o) => (
                <Button
                    key={o.value}
                    type="button"
                    size="sm"
                    variant={selected === o.value ? 'default' : 'outline'}
                    aria-pressed={selected === o.value}
                    onClick={() => onSelect(o.value)}
                >
                    {o.label}
                </Button>
            ))}
        </div>
    );
}

export function OvertimeRequestSheet() {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [day, setDay] = useState<OvertimeDay>('TODAY');
    const [hourChoice, setHourChoice] = useState<OvertimeHourChoice | null>(
        null,
    );
    const [otherHours, setOtherHours] = useState('');
    const [note, setNote] = useState('');
    const [pending, startTransition] = useTransition();

    const workDate = resolveOvertimeDay(day, toBusinessDateString(new Date()));
    const hours = resolveOvertimeHours(hourChoice, otherHours);
    const canSubmit = !pending && hours !== null;

    const reset = () => {
        setDay('TODAY');
        setHourChoice(null);
        setOtherHours('');
        setNote('');
    };

    const submit = () => {
        if (!canSubmit || hours === null) return;
        startTransition(async () => {
            const result = await createMyOvertimeRequest({
                workDate,
                hours,
                note: note.trim() || undefined,
            });
            if (!result.success) {
                toast.error(result.error ?? 'Gagal mengirim pengajuan lembur');
                return;
            }
            toast.success('Pengajuan lembur terkirim');
            setOpen(false);
            reset();
            router.refresh();
        });
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                <Button variant="outline" className="w-full h-11">
                    <Clock4 className="h-4 w-4 mr-2" aria-hidden="true" />
                    Ajukan Lembur
                </Button>
            </DialogTrigger>
            <DialogContent mobileSheet>
                <DialogHeader>
                    <DialogTitle>Ajukan Lembur</DialogTitle>
                    <DialogDescription>
                        Pengajuan dikirim ke HRD untuk diperiksa. Besar lembur
                        yang dibayar mengikuti aturan lembur perusahaan.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-2">
                    <p className="text-sm font-medium">Tanggal lembur</p>
                    <ChipGroup
                        options={OVERTIME_DAY_OPTIONS}
                        selected={day}
                        onSelect={setDay}
                    />
                    <div className="bg-muted rounded-md p-3 text-sm">
                        {formatOvertimeDate(workDate)}
                    </div>
                </div>

                <div className="space-y-2">
                    <p className="text-sm font-medium">Berapa jam?</p>
                    <ChipGroup
                        options={OVERTIME_HOUR_OPTIONS}
                        selected={hourChoice}
                        onSelect={setHourChoice}
                    />
                    {hourChoice === 'OTHER' && (
                        <div className="space-y-1">
                            <Label htmlFor="overtime-hours">Jumlah jam</Label>
                            <Input
                                id="overtime-hours"
                                inputMode="decimal"
                                value={otherHours}
                                placeholder="Contoh: 1,5"
                                onChange={(e) => setOtherHours(e.target.value)}
                            />
                            {otherHours.trim() !== '' && hours === null && (
                                <p className="text-xs text-destructive">
                                    Isi 0,5 sampai 12 jam, kelipatan setengah
                                    jam.
                                </p>
                            )}
                        </div>
                    )}
                </div>

                <div className="space-y-1">
                    <Label htmlFor="overtime-note">Keterangan</Label>
                    <Input
                        id="overtime-note"
                        value={note}
                        maxLength={OVERTIME_NOTE_MAX_LENGTH}
                        placeholder="Pekerjaan lembur (boleh kosong)"
                        onChange={(e) => setNote(e.target.value)}
                    />
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => setOpen(false)}
                    >
                        Batal
                    </Button>
                    <Button
                        type="button"
                        onClick={submit}
                        disabled={!canSubmit}
                    >
                        {pending && (
                            <Loader2
                                className="h-4 w-4 mr-2 animate-spin"
                                aria-hidden="true"
                            />
                        )}
                        Kirim Pengajuan
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
