'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
    cancelOvertimeRequest,
    reviewOvertimeRequest,
} from '@/actions/hrd/overtime';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { OVERTIME_NOTE_MAX_LENGTH } from '@/lib/hrd/overtime-presets';
import type { OvertimeSource } from '@/services/hrd/weekly-payroll-policy';
import {
    isApprovalPrimary,
    overtimeActionImpact,
    type OvertimeAction,
    type OvertimeStatus,
} from './overtime-labels';

export type { OvertimeAction };

export interface OvertimeActionTarget {
    id: string;
    summary: string;
    status: OvertimeStatus;
    /** 'YYYY-MM-DD' */
    workDate: string;
}

const WARNING_CLASS =
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100';

const COPY: Record<
    OvertimeAction,
    { title: string; button: string; done: string }
> = {
    APPROVE: {
        title: 'Setujui lembur',
        button: 'Setujui',
        done: 'Lembur disetujui',
    },
    REJECT: { title: 'Tolak lembur', button: 'Tolak', done: 'Lembur ditolak' },
    CANCEL: {
        title: 'Batalkan lembur',
        button: 'Batalkan lembur',
        done: 'Lembur dibatalkan',
    },
};

function runAction(
    action: OvertimeAction,
    id: string,
    notes: string | undefined,
) {
    if (action === 'CANCEL') return cancelOvertimeRequest(id, notes);
    return reviewOvertimeRequest(id, action, notes);
}

function buttonVariant(
    action: OvertimeAction | null,
    source: OvertimeSource,
): 'default' | 'outline' | 'destructive' {
    if (action !== 'APPROVE') return 'destructive';
    return isApprovalPrimary(source) ? 'default' : 'outline';
}

function ImpactNote({
    action,
    source,
    target,
}: {
    action: OvertimeAction;
    source: OvertimeSource;
    target: OvertimeActionTarget;
}) {
    const impact = overtimeActionImpact(action, source, target);
    if (impact.tone === 'warning') {
        return (
            <Alert className={WARNING_CLASS}>
                <AlertDescription>{impact.text}</AlertDescription>
            </Alert>
        );
    }
    return <p className="text-sm text-muted-foreground">{impact.text}</p>;
}

interface Props {
    action: OvertimeAction | null;
    target: OvertimeActionTarget | null;
    overtimeSource: OvertimeSource;
    onClose: () => void;
    onDone: () => void;
}

export function OvertimeActionDialog({
    action,
    target,
    overtimeSource,
    onClose,
    onDone,
}: Props) {
    const [notes, setNotes] = useState('');
    const [pending, startTransition] = useTransition();
    const open = action !== null && target !== null;
    const copy = action ? COPY[action] : null;

    const close = () => {
        setNotes('');
        onClose();
    };

    const confirm = () => {
        if (!action || !target) return;
        startTransition(async () => {
            const res = await runAction(
                action,
                target.id,
                notes.trim() || undefined,
            );
            if (!res.success) {
                toast.error(res.error ?? 'Gagal memproses lembur');
                return;
            }
            toast.success(COPY[action].done);
            setNotes('');
            onDone();
        });
    };

    return (
        <Dialog open={open} onOpenChange={(next) => !next && close()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{copy?.title}</DialogTitle>
                    <DialogDescription>{target?.summary}</DialogDescription>
                </DialogHeader>
                {action && target && (
                    <ImpactNote
                        action={action}
                        source={overtimeSource}
                        target={target}
                    />
                )}
                <div className="grid gap-1.5">
                    <Label htmlFor="overtime-action-notes">
                        Catatan untuk karyawan (boleh kosong)
                    </Label>
                    <Textarea
                        id="overtime-action-notes"
                        value={notes}
                        maxLength={OVERTIME_NOTE_MAX_LENGTH}
                        placeholder="Contoh: alasan ditolak"
                        onChange={(e) => setNotes(e.target.value)}
                    />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={close}>
                        Kembali
                    </Button>
                    <Button
                        variant={buttonVariant(action, overtimeSource)}
                        onClick={confirm}
                        disabled={pending}
                    >
                        {pending && (
                            <Loader2
                                className="h-4 w-4 mr-2 animate-spin"
                                aria-hidden="true"
                            />
                        )}
                        {copy?.button}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
