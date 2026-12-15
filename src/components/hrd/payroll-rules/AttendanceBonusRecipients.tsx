'use client';

import { memo, useCallback, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { saveAttendanceBonusRecipients } from '@/actions/hrd/payroll-rules';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { RupiahInput } from '@/components/ui/rupiah-input';
import { formatIndonesianPrice } from '@/lib/utils/price-format';
import { MAX_ATTENDANCE_BONUS_AMOUNT } from '@/services/hrd/weekly-payroll-policy';
import type { AttendanceBonusCandidate } from '@/services/hrd/weekly-payroll-policy-reader';

interface AttendanceBonusRecipientsProps {
    /** Semua karyawan aktif harian/borongan, penerima maupun bukan. */
    initialCandidates: AttendanceBonusCandidate[];
    /** Nominal standar pada aturan tersimpan. */
    defaultAmount: number;
    isBonusEnabled: boolean;
    canEdit: boolean;
}

type RowPatch = Partial<
    Pick<AttendanceBonusCandidate, 'isRecipient' | 'amount'>
>;

const PAY_TYPE_LABEL: Record<AttendanceBonusCandidate['payType'], string> = {
    DAILY: 'Harian',
    PIECE: 'Borongan',
    MONTHLY: 'Bulanan',
};

function selectionKey(rows: readonly AttendanceBonusCandidate[]): string {
    return JSON.stringify(
        rows.filter((r) => r.isRecipient).map((r) => [r.employeeId, r.amount]),
    );
}

/** Nominal khusus: kosong atau 0 berarti ikut nominal standar. */
function toPersonalAmount(amount: number | null): number | null {
    if (amount === null || !Number.isFinite(amount) || amount <= 0) return null;
    return Math.min(Math.round(amount), MAX_ATTENDANCE_BONUS_AMOUNT);
}

interface RecipientRowProps {
    row: AttendanceBonusCandidate;
    disabled: boolean;
    onChange: (employeeId: string, patch: RowPatch) => void;
}

/** Dimemo: mengetik nominal satu karyawan tidak merender ulang ratusan baris lain. */
const RecipientRow = memo(function RecipientRow({
    row,
    disabled,
    onChange,
}: RecipientRowProps) {
    return (
        <tr className="border-t">
            <td className="p-3">
                <Checkbox
                    aria-label={`Penerima premi hadir: ${row.name}`}
                    checked={row.isRecipient}
                    disabled={disabled}
                    onCheckedChange={(checked) =>
                        onChange(row.employeeId, {
                            isRecipient: checked === true,
                            amount: checked === true ? row.amount : null,
                        })
                    }
                />
            </td>
            <td className="p-3 font-mono text-xs">{row.code}</td>
            <td className="p-3">{row.name}</td>
            <td className="p-3 text-muted-foreground">
                {PAY_TYPE_LABEL[row.payType]}
            </td>
            <td className="p-3">
                <RupiahInput
                    aria-label={`Nominal khusus premi hadir ${row.name}`}
                    className="max-w-[180px]"
                    placeholder="Standar"
                    value={row.amount}
                    disabled={disabled || !row.isRecipient}
                    onValueChange={(amount) =>
                        onChange(row.employeeId, {
                            amount: toPersonalAmount(amount),
                        })
                    }
                />
            </td>
        </tr>
    );
});

export function AttendanceBonusRecipients({
    initialCandidates,
    defaultAmount,
    isBonusEnabled,
    canEdit,
}: AttendanceBonusRecipientsProps) {
    const [rows, setRows] = useState(initialCandidates);
    const [savedKey, setSavedKey] = useState(() =>
        selectionKey(initialCandidates),
    );
    const [query, setQuery] = useState('');
    const [isSaving, startTransition] = useTransition();

    const disabled = !canEdit || isSaving;
    const visibleRows = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return rows;
        return rows.filter((r) =>
            `${r.name} ${r.code}`.toLowerCase().includes(needle),
        );
    }, [rows, query]);
    const recipientCount = rows.filter((r) => r.isRecipient).length;
    const isChanged = selectionKey(rows) !== savedKey;

    // Stabil antar-render, dan baris lain tetap objek yang sama, supaya memo baris bekerja.
    const updateRow = useCallback(
        (employeeId: string, patch: RowPatch) =>
            setRows((prev) =>
                prev.map((r) =>
                    r.employeeId === employeeId ? { ...r, ...patch } : r,
                ),
            ),
        [],
    );

    const setVisibleRows = (isRecipient: boolean) => {
        const ids = new Set(visibleRows.map((r) => r.employeeId));
        setRows((prev) =>
            prev.map((r) =>
                ids.has(r.employeeId)
                    ? {
                          ...r,
                          isRecipient,
                          amount: isRecipient ? r.amount : null,
                      }
                    : r,
            ),
        );
    };

    const save = () => {
        const recipients = rows
            .filter((r) => r.isRecipient)
            .map((r) => ({ employeeId: r.employeeId, amount: r.amount }));
        const submittedKey = selectionKey(rows);
        startTransition(async () => {
            const res = await saveAttendanceBonusRecipients({ recipients });
            if (res.success) {
                setSavedKey(submittedKey);
                toast.success(
                    `Penerima premi hadir disimpan (${recipients.length} karyawan)`,
                );
            } else {
                toast.error(
                    res.error || 'Gagal menyimpan penerima premi hadir',
                );
            }
        });
    };

    if (rows.length === 0) {
        return (
            <p className="text-sm text-muted-foreground">
                Belum ada karyawan harian atau borongan yang aktif.
            </p>
        );
    }

    return (
        <div className="space-y-4">
            {!isBonusEnabled && (
                <p className="text-sm text-amber-700">
                    Premi hadir belum aktif. Daftar ini baru dipakai setelah
                    premi hadir diaktifkan dan aturannya disimpan.
                </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Input
                    type="search"
                    aria-label="Cari karyawan"
                    placeholder="Cari nama atau kode"
                    className="max-w-[260px]"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                {canEdit && (
                    <>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={disabled}
                            onClick={() => setVisibleRows(true)}
                        >
                            Centang semua yang tampil
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={disabled}
                            onClick={() => setVisibleRows(false)}
                        >
                            Hapus centang yang tampil
                        </Button>
                    </>
                )}
                <span className="text-sm text-muted-foreground">
                    {recipientCount} dari {rows.length} karyawan menerima premi
                </span>
            </div>

            <div className="rounded-xl border overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left">
                        <tr>
                            <th className="p-3 w-12">
                                <span className="sr-only">Penerima</span>
                            </th>
                            <th className="p-3 font-medium">Kode</th>
                            <th className="p-3 font-medium">Nama</th>
                            <th className="p-3 font-medium">Skema</th>
                            <th className="p-3 font-medium">
                                Nominal khusus (Rp)
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {visibleRows.length === 0 && (
                            <tr>
                                <td
                                    colSpan={5}
                                    className="p-6 text-center text-muted-foreground"
                                >
                                    Tidak ada karyawan yang cocok
                                </td>
                            </tr>
                        )}
                        {visibleRows.map((row) => (
                            <RecipientRow
                                key={row.employeeId}
                                row={row}
                                disabled={disabled}
                                onChange={updateRow}
                            />
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="text-xs text-muted-foreground">
                Nominal khusus kosong berarti ikut nominal standar (Rp{' '}
                {formatIndonesianPrice(defaultAmount)} per minggu).
            </p>
            {canEdit && (
                <div className="flex flex-wrap items-center gap-3">
                    <Button onClick={save} disabled={disabled || !isChanged}>
                        {isSaving ? 'Menyimpan…' : 'Simpan penerima'}
                    </Button>
                    {isChanged && (
                        <span role="status" className="text-xs text-amber-700">
                            Ada perubahan yang belum disimpan
                        </span>
                    )}
                </div>
            )}
        </div>
    );
}
