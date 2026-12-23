'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
    applyPieceRecalculationAction,
    previewPieceRecalculationAction,
} from '@/actions/hrd/piece-recalculation';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PieceRecalculationPreview } from '@/services/hrd/piece-recalculation-service';
import {
    formatRupiahAmount,
    PieceRecalculationPreviewPanel,
} from './PieceRecalculationPreviewPanel';

interface Range {
    from: string;
    to: string;
}

const EMPTY_RANGE: Range = { from: '', to: '' };
const PREVIEW_FAILED = 'Gagal menghitung dampak. Coba lagi.';
const APPLY_FAILED = 'Gagal menerapkan hitung ulang. Coba lagi.';

async function requestPreview(
    range: Range,
): Promise<PieceRecalculationPreview | null> {
    try {
        const res = await previewPieceRecalculationAction(range);
        if (res.success) return res.data;
        toast.error(res.error || PREVIEW_FAILED);
    } catch {
        toast.error(PREVIEW_FAILED);
    }
    return null;
}

/** Yang dikirim = rentang dan ringkasan pratinjau yang dilihat pengguna. */
async function requestApply(preview: PieceRecalculationPreview): Promise<void> {
    const { from, to, rows, totalBefore, totalAfter } = preview;
    try {
        const res = await applyPieceRecalculationAction({
            from,
            to,
            expected: { changedCount: rows.length, totalBefore, totalAfter },
        });
        if (res.success) {
            toast.success(
                `Upah ${res.data.changedCount} hari kerja operator sudah dihitung ulang`,
            );
        } else {
            toast.error(res.error || APPLY_FAILED);
        }
    } catch {
        toast.error(APPLY_FAILED);
    }
}

/**
 * Status layar hitung ulang. Pratinjau dibuang begitu tanggal berubah, dan
 * kolom tanggal dikunci selama menunggu server, sehingga yang diterapkan selalu
 * sama dengan yang dilihat.
 */
function useRecalculation() {
    const [range, setRange] = useState<Range>(EMPTY_RANGE);
    const [preview, setPreview] = useState<PieceRecalculationPreview | null>(
        null,
    );
    const [isChecking, startChecking] = useTransition();
    const [isApplying, startApplying] = useTransition();

    const changeRange = (next: Range) => {
        setRange(next);
        setPreview(null);
    };
    const check = () => {
        setPreview(null);
        startChecking(async () => setPreview(await requestPreview(range)));
    };
    /** Berhasil atau gagal, pratinjau lama tidak boleh diterapkan lagi. */
    const apply = () => {
        if (!preview) return;
        startApplying(async () => {
            await requestApply(preview);
            setPreview(null);
        });
    };

    return {
        range,
        preview,
        isChecking,
        isApplying,
        changeRange,
        check,
        apply,
    };
}

function DateField({
    id,
    label,
    value,
    disabled,
    onChange,
}: {
    id: string;
    label: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <div className="space-y-1">
            <Label htmlFor={id}>{label}</Label>
            <Input
                id={id}
                type="date"
                required
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

function ConfirmDialog({
    preview,
    onCancel,
    onConfirm,
}: {
    /** null = dialog tertutup. */
    preview: PieceRecalculationPreview | null;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    return (
        <AlertDialog
            open={preview !== null}
            onOpenChange={(open) => {
                if (!open) onCancel();
            }}
        >
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Terapkan upah baru?</AlertDialogTitle>
                    <AlertDialogDescription>
                        {preview &&
                            `${preview.rows.length} hari kerja operator akan diubah. Total ${formatRupiahAmount(preview.totalBefore)} menjadi ${formatRupiahAmount(preview.totalAfter)}. Slip di minggu yang sudah dibayar ikut berubah.`}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Batal</AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm}>
                        Ya, terapkan
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

function CardIntro() {
    return (
        <div className="space-y-1">
            <h2 id="piece-recalc-title" className="text-base font-semibold">
                Hitung ulang hasil yang sudah tercatat
            </h2>
            <p className="text-xs text-muted-foreground">
                Upah pada tanggal yang dipilih dihitung lagi memakai tarif yang
                tersimpan sekarang, paling lama 31 hari sekali jalan.
            </p>
            <p className="text-xs text-amber-700">
                Perhatian: tanggal di minggu yang gajinya sudah dibayar akan
                ikut mengubah slip minggu itu.
            </p>
        </div>
    );
}

function RangeForm({
    range,
    isBusy,
    isChecking,
    onChange,
    onCheck,
}: {
    range: Range;
    isBusy: boolean;
    isChecking: boolean;
    onChange: (next: Range) => void;
    onCheck: () => void;
}) {
    return (
        <div className="flex flex-wrap items-end gap-3">
            <DateField
                id="piece-recalc-from"
                label="Dari tanggal"
                value={range.from}
                disabled={isBusy}
                onChange={(from) => onChange({ ...range, from })}
            />
            <DateField
                id="piece-recalc-to"
                label="Sampai tanggal"
                value={range.to}
                disabled={isBusy}
                onChange={(to) => onChange({ ...range, to })}
            />
            <Button
                variant="outline"
                disabled={isBusy || !range.from || !range.to}
                onClick={onCheck}
            >
                {isChecking ? 'Menghitung…' : 'Lihat dampak'}
            </Button>
        </div>
    );
}

export function PieceRecalculationCard() {
    const state = useRecalculation();
    const [isConfirming, setConfirming] = useState(false);
    const { preview } = state;
    const isBusy = state.isChecking || state.isApplying;

    return (
        <section aria-labelledby="piece-recalc-title" className="space-y-4">
            <CardIntro />
            <RangeForm
                range={state.range}
                isBusy={isBusy}
                isChecking={state.isChecking}
                onChange={state.changeRange}
                onCheck={state.check}
            />
            {preview && (
                <PieceRecalculationPreviewPanel
                    preview={preview}
                    isBusy={isBusy}
                    isApplying={state.isApplying}
                    onApply={() => setConfirming(true)}
                />
            )}
            <ConfirmDialog
                preview={isConfirming ? preview : null}
                onCancel={() => setConfirming(false)}
                onConfirm={() => {
                    setConfirming(false);
                    state.apply();
                }}
            />
        </section>
    );
}
