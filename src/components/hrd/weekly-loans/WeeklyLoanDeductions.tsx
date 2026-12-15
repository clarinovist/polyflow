'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { recordWeeklyLoanDeductions } from '@/actions/hrd/weekly-loan-deductions';
import { formatIdr } from '@/components/hrd/payslipFormat';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RupiahInput } from '@/components/ui/rupiah-input';
import {
    amountIssue,
    changedItems,
    initialAmounts,
    toDraftAmount,
    withSuggestions,
    type LoanDeductionEntry,
} from './loan-deduction-draft';

interface WeeklyLoanDeductionsProps {
    /** Hari pertama minggu gajian, YYYY-MM-DD. */
    weekStart: string;
    entries: LoanDeductionEntry[];
    canEdit: boolean;
    /** Kasbon aktif milik karyawan nonaktif, yang tidak muncul di rekap gaji. */
    inactiveLoanCount: number;
}

function DeductionRow({
    entry,
    amount,
    disabled,
    onChange,
}: {
    entry: LoanDeductionEntry;
    amount: number | null;
    disabled: boolean;
    onChange: (loanId: string, amount: number | null) => void;
}) {
    const { line } = entry;
    const issue = amountIssue(entry, amount);
    return (
        <tr className="border-t align-top">
            <td className="p-3">
                {entry.employeeName}
                <span className="block font-mono text-xs text-muted-foreground">
                    {line.loanNumber}
                </span>
            </td>
            <td className="p-3 text-right">
                {formatIdr(line.remainingBalance)}
            </td>
            <td className="p-3 text-right">
                {line.installmentAmount === null
                    ? 'Lunas bulan depan'
                    : formatIdr(line.installmentAmount)}
            </td>
            <td className="p-3 text-right">{formatIdr(entry.payBeforeLoan)}</td>
            <td className="p-3">
                <RupiahInput
                    aria-label={`Potongan kasbon ${entry.employeeName}`}
                    className="ml-auto max-w-[160px]"
                    placeholder="Tidak dipotong"
                    value={amount}
                    disabled={disabled}
                    onValueChange={(value) =>
                        onChange(line.loanId, toDraftAmount(value))
                    }
                />
                {line.paidElsewhere > 0 && (
                    <p className="mt-1 text-right text-xs text-amber-700">
                        Minggu ini sudah dibayar {formatIdr(line.paidElsewhere)}{' '}
                        lewat halaman Kasbon
                    </p>
                )}
                {issue && (
                    <p
                        role="alert"
                        className={
                            'mt-1 text-right text-xs ' +
                            (issue.isBlocking
                                ? 'text-destructive'
                                : 'text-amber-700')
                        }
                    >
                        {issue.message}
                    </p>
                )}
            </td>
        </tr>
    );
}

export function WeeklyLoanDeductions({
    weekStart,
    entries,
    canEdit,
    inactiveLoanCount,
}: WeeklyLoanDeductionsProps) {
    const router = useRouter();
    const [amounts, setAmounts] = useState(() => initialAmounts(entries));
    const [isSaving, startTransition] = useTransition();

    const items = changedItems(entries, amounts);
    const hasSuggestion = entries.some(
        ({ line }) => line.suggested > 0 && amounts[line.loanId] === null,
    );

    const save = () => {
        if (items.length === 0) {
            toast.info('Belum ada potongan yang diubah');
            return;
        }
        const changedIds = new Set(items.map((item) => item.loanId));
        const issues = entries
            .filter(({ line }) => changedIds.has(line.loanId))
            .map((entry) => ({
                name: entry.employeeName,
                issue: amountIssue(entry, amounts[entry.line.loanId]),
            }))
            .filter(({ issue }) => issue !== null);
        if (issues.some(({ issue }) => issue?.isBlocking)) {
            toast.error('Ada potongan yang melebihi sisa kasbon');
            return;
        }
        const names = issues.map(({ name }) => name).join(', ');
        if (
            names &&
            !window.confirm(
                `Potongan melebihi gaji minggu ini untuk ${names}. Tetap simpan?`,
            )
        ) {
            return;
        }
        startTransition(async () => {
            const res = await recordWeeklyLoanDeductions({ weekStart, items });
            if (res.success) {
                toast.success('Potongan kasbon disimpan');
                router.refresh();
            } else {
                toast.error(res.error || 'Gagal menyimpan potongan kasbon');
            }
        });
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">
                    Potongan kasbon minggu ini
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                    Jumlah yang disimpan dipotong dari gaji minggu ini,
                    mengurangi sisa kasbon, dan tercetak di slip. Kosongkan bila
                    tidak dipotong.
                </p>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-sm">
                        <thead className="bg-muted/40 text-left">
                            <tr>
                                <th className="p-3">Karyawan</th>
                                <th className="p-3 text-right">Sisa kasbon</th>
                                <th className="p-3 text-right">Cicilan</th>
                                <th className="p-3 text-right">
                                    Gaji sebelum kasbon
                                </th>
                                <th className="p-3 text-right">
                                    Potongan (Rp)
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {entries.map((entry) => (
                                <DeductionRow
                                    key={entry.line.loanId}
                                    entry={entry}
                                    amount={amounts[entry.line.loanId]}
                                    disabled={!canEdit || isSaving}
                                    onChange={(loanId, amount) =>
                                        setAmounts((prev) => ({
                                            ...prev,
                                            [loanId]: amount,
                                        }))
                                    }
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
                {canEdit && (
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={isSaving || !hasSuggestion}
                            onClick={() =>
                                setAmounts((prev) =>
                                    withSuggestions(entries, prev),
                                )
                            }
                        >
                            Isi sesuai cicilan
                        </Button>
                        <Button
                            type="button"
                            disabled={isSaving}
                            onClick={save}
                        >
                            {isSaving ? 'Menyimpan…' : 'Simpan potongan'}
                        </Button>
                        {items.length > 0 && (
                            <span
                                role="status"
                                className="text-xs text-amber-700"
                            >
                                Ada perubahan yang belum disimpan
                            </span>
                        )}
                    </div>
                )}
                {inactiveLoanCount > 0 && (
                    <p className="text-xs text-muted-foreground">
                        {inactiveLoanCount} kasbon aktif milik karyawan nonaktif
                        tidak tampil di sini.{' '}
                        <Link href="/hrd/loans" className="underline">
                            Catat pembayarannya di halaman Kasbon
                        </Link>
                    </p>
                )}
            </CardContent>
        </Card>
    );
}
