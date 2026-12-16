'use client';

import { useState, useTransition } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { recordOvertime } from '@/actions/hrd/overtime';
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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    OVERTIME_NOTE_MAX_LENGTH,
    parseOvertimeHours,
} from '@/lib/hrd/overtime-presets';

interface Props {
    employees: ReadonlyArray<{ id: string; code: string; name: string }>;
    today: string;
    onSaved: () => void;
}

export function OvertimeRecordDialog({ employees, today, onSaved }: Props) {
    const [open, setOpen] = useState(false);
    const [employeeId, setEmployeeId] = useState('');
    const [workDate, setWorkDate] = useState(today);
    const [hoursText, setHoursText] = useState('');
    const [note, setNote] = useState('');
    const [pending, startTransition] = useTransition();

    const hours = parseOvertimeHours(hoursText);
    const canSubmit =
        !pending && employeeId !== '' && workDate !== '' && hours !== null;

    const handleOpenChange = (next: boolean) => {
        if (next) {
            setEmployeeId('');
            setWorkDate(today);
            setHoursText('');
            setNote('');
        }
        setOpen(next);
    };

    const submit = () => {
        if (!canSubmit || hours === null) return;
        startTransition(async () => {
            const res = await recordOvertime(employeeId, {
                workDate,
                hours,
                note: note.trim() || undefined,
            });
            if (!res.success) {
                toast.error(res.error ?? 'Gagal mencatat lembur');
                return;
            }
            toast.success('Lembur dicatat dan langsung disetujui');
            setOpen(false);
            onSaved();
        });
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button>
                    <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                    Catat Lembur
                </Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Catat Lembur</DialogTitle>
                    <DialogDescription>
                        Lembur yang dicatat HRD langsung berstatus disetujui.
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4">
                    <div className="grid gap-1.5">
                        <Label htmlFor="overtime-employee">Karyawan</Label>
                        <Select
                            value={employeeId}
                            onValueChange={setEmployeeId}
                        >
                            <SelectTrigger id="overtime-employee">
                                <SelectValue placeholder="Pilih karyawan" />
                            </SelectTrigger>
                            <SelectContent>
                                {employees.map((e) => (
                                    <SelectItem key={e.id} value={e.id}>
                                        {e.code} — {e.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="grid gap-1.5">
                            <Label htmlFor="overtime-date">Tanggal</Label>
                            <Input
                                id="overtime-date"
                                type="date"
                                value={workDate}
                                onChange={(e) => setWorkDate(e.target.value)}
                            />
                        </div>
                        <div className="grid gap-1.5">
                            <Label htmlFor="overtime-hours-hrd">
                                Jam lembur
                            </Label>
                            <Input
                                id="overtime-hours-hrd"
                                inputMode="decimal"
                                placeholder="Contoh: 2 atau 1,5"
                                value={hoursText}
                                onChange={(e) => setHoursText(e.target.value)}
                            />
                        </div>
                    </div>
                    {hoursText.trim() !== '' && hours === null && (
                        <p className="text-xs text-destructive">
                            Isi 0,5 sampai 12 jam, kelipatan setengah jam.
                        </p>
                    )}
                    <div className="grid gap-1.5">
                        <Label htmlFor="overtime-note-hrd">Keterangan</Label>
                        <Input
                            id="overtime-note-hrd"
                            value={note}
                            maxLength={OVERTIME_NOTE_MAX_LENGTH}
                            placeholder="Boleh kosong"
                            onChange={(e) => setNote(e.target.value)}
                        />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => setOpen(false)}>
                        Batal
                    </Button>
                    <Button onClick={submit} disabled={!canSubmit}>
                        {pending && (
                            <Loader2
                                className="h-4 w-4 mr-2 animate-spin"
                                aria-hidden="true"
                            />
                        )}
                        Simpan
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
