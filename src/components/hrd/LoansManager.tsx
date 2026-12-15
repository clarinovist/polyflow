'use client';

import { useState, useEffect, Fragment } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    listLoans,
    createLoan,
    markLoanDefaulted,
    recordLoanPayment,
    getLoanPortfolioSummary,
} from '@/actions/hrd/payroll-monthly';
import { getEmployees } from '@/actions/admin/employees';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { Download } from 'lucide-react';
import { toDecimalNumber } from '@/lib/utils/utils';

type LoanStatus = 'ACTIVE' | 'PAID_OFF' | 'DEFAULTED';
const STATUS_LABEL: Record<LoanStatus, string> = {
    ACTIVE: 'Aktif',
    PAID_OFF: 'Lunas',
    DEFAULTED: 'Macet',
};

const EMPTY_LOAN_FORM = {
    employeeId: '',
    date: '',
    principalAmount: '',
    reason: '',
    repaymentType: 'INSTALLMENT' as 'INSTALLMENT' | 'FULL_NEXT_MONTH',
    installmentAmount: '',
    collateralDescription: '',
};

const STATUS_BADGE: Record<LoanStatus, string> = {
    ACTIVE: 'bg-amber-500/10 text-amber-700',
    PAID_OFF: 'bg-green-500/10 text-green-700',
    DEFAULTED: 'bg-red-500/10 text-red-700',
};

function formatIdr(n: number) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(n);
}

/** Decimal may arrive as number, string, or Prisma Decimal after Server Action serialization. */
const toN = (v: unknown): number => toDecimalNumber(v);

async function uploadLoanDoc(
    file: File,
    entityId: string,
): Promise<string | null> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('entityId', entityId);
    fd.append('category', 'loan');
    const res = await fetch('/api/upload/hrd-doc', {
        method: 'POST',
        body: fd,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { publicUrl?: string };
    return json.publicUrl ?? null;
}

export function LoansManager() {
    const [employees, setEmployees] = useState<
        { id: string; name: string; code: string }[]
    >([]);
    const [loans, setLoans] = useState<
        Array<{
            id: string;
            loanNumber: string;
            date: string | Date;
            principalAmount: unknown;
            remainingBalance: unknown;
            repaymentType: 'INSTALLMENT' | 'FULL_NEXT_MONTH';
            status: LoanStatus;
            installmentAmount: unknown;
            reason: string | null;
            collateralDescription: string | null;
            collateralPhotoUrl: string | null;
            employee: { code: string; name: string };
            payments: Array<{
                id: string;
                amount: unknown;
                date: string | Date;
                notes: string | null;
            }>;
        }>
    >([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isPaying, setIsPaying] = useState(false);
    // Ganti key untuk mengosongkan input file setelah kasbon tersimpan.
    const [fileInputKey, setFileInputKey] = useState(0);
    const [filterStatus, setFilterStatus] = useState<
        'ACTIVE' | 'PAID_OFF' | 'DEFAULTED' | 'ALL'
    >('ACTIVE');
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [collateralFile, setCollateralFile] = useState<File | null>(null);
    const [payForm, setPayForm] = useState<{
        loanId: string;
        amount: string;
        date: string;
        notes: string;
    }>({ loanId: '', amount: '', date: '', notes: '' });
    const [portfolio, setPortfolio] = useState<{
        activeCount: number;
        paidOffCount: number;
        defaultedCount: number;
        sumPrincipalActive: number;
        sumRemainingActive: number;
    } | null>(null);

    const [form, setForm] = useState(EMPTY_LOAN_FORM);
    const needsInstallment = form.repaymentType === 'INSTALLMENT';
    const installmentValue = Number(form.installmentAmount);
    const isInstallmentValid =
        !needsInstallment ||
        (Number.isFinite(installmentValue) && installmentValue > 0);
    const canSubmitLoan =
        !!form.employeeId &&
        !!form.date &&
        Number(form.principalAmount) > 0 &&
        isInstallmentValid;

    const load = async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const [empRes, loanRes, portRes] = await Promise.all([
                getEmployees(),
                listLoans(
                    filterStatus === 'ALL' ? undefined : { status: filterStatus },
                ),
                getLoanPortfolioSummary(),
            ]);
            if (empRes.success && Array.isArray(empRes.data)) {
                setEmployees(
                    empRes.data.map(
                        (e: { id: string; name: string; code: string }) => ({
                            id: e.id,
                            name: e.name,
                            code: e.code,
                        }),
                    ),
                );
            }
            setLoans(loanRes.success ? (loanRes.data ?? []) : []);
            if (!loanRes.success) {
                setLoadError(loanRes.error || 'Gagal memuat daftar kasbon');
            }
            setPortfolio(portRes.success ? (portRes.data ?? null) : null);
        } catch {
            setLoans([]);
            setLoadError('Gagal memuat daftar kasbon');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filterStatus]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;
        if (!form.employeeId || !form.date || !(Number(form.principalAmount) > 0)) {
            toast.error('Lengkapi data wajib: karyawan, tanggal, dan jumlah');
            return;
        }
        if (!isInstallmentValid) {
            toast.error('Isi cicilan per gajian lebih dari 0');
            return;
        }
        setIsSubmitting(true);
        try {
            let collateralPhotoUrl: string | undefined;
            if (collateralFile) {
                const url = await uploadLoanDoc(
                    collateralFile,
                    form.employeeId,
                );
                if (!url) {
                    toast.error('Gagal upload foto jaminan');
                    return;
                }
                collateralPhotoUrl = url;
            }
            const res = await createLoan({
                employeeId: form.employeeId,
                date: new Date(form.date),
                principalAmount: Number(form.principalAmount),
                reason: form.reason || undefined,
                repaymentType: form.repaymentType,
                installmentAmount:
                    form.repaymentType === 'INSTALLMENT'
                        ? Number(form.installmentAmount)
                        : undefined,
                collateralDescription: form.collateralDescription || undefined,
                collateralPhotoUrl,
            });
            if (res.success) {
                toast.success(`Kasbon dibuat: ${res.data.loanNumber}`);
                setForm(EMPTY_LOAN_FORM);
                setCollateralFile(null);
                setFileInputKey((k) => k + 1);
                load();
            } else {
                toast.error(res.error || 'Gagal membuat kasbon');
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Gagal membuat kasbon');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDefaulted = async (id: string, loanNumber: string) => {
        if (!confirm(`Tandai kasbon ${loanNumber} sebagai macet?`))
            return;
        const res = await markLoanDefaulted(id);
        if (res.success) {
            toast.success('Kasbon ditandai macet');
            load();
        } else {
            toast.error(res.error || 'Gagal menandai kasbon macet');
        }
    };

    const openPayForm = (loan: {
        id: string;
        remainingBalance: unknown;
    }) => {
        setPayForm({
            loanId: loan.id,
            amount: String(toN(loan.remainingBalance)),
            date: format(new Date(), 'yyyy-MM-dd'),
            notes: '',
        });
        setExpandedId(loan.id);
    };

    const handlePaySubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const loan = loans.find((l) => l.id === payForm.loanId);
        if (!loan || !payForm.amount || !payForm.date) {
            toast.error('Lengkapi jumlah dan tanggal pembayaran');
            return;
        }
        const amount = Number(payForm.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            toast.error('Jumlah pembayaran tidak valid');
            return;
        }
        if (isPaying) return;
        const isPayoff = amount === toN(loan.remainingBalance);
        const ok = confirm(
            isPayoff
                ? `Catat pembayaran ${formatIdr(amount)}? Jumlah ini sama dengan sisa kasbon, jadi kasbon ${loan.loanNumber} akan ditandai lunas.`
                : `Catat pembayaran ${formatIdr(amount)} untuk kasbon ${loan.loanNumber}?`,
        );
        if (!ok) return;
        setIsPaying(true);
        try {
            const res = await recordLoanPayment(loan.id, {
                amount,
                date: new Date(payForm.date),
                notes: payForm.notes || undefined,
            });
            if (res.success) {
                toast.success(
                    res.data.loan.status === 'PAID_OFF'
                        ? `Pembayaran dicatat — kasbon ${loan.loanNumber} lunas`
                        : `Pembayaran dicatat — sisa ${formatIdr(toN(res.data.loan.remainingBalance))}`,
                );
                setPayForm({
                    loanId: '',
                    amount: '',
                    date: '',
                    notes: '',
                });
                load();
            } else {
                toast.error(res.error || 'Gagal mencatat pembayaran');
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Gagal mencatat pembayaran');
        } finally {
            setIsPaying(false);
        }
    };

    return (
        <div className="space-y-4">
            {portfolio && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="rounded-xl border bg-card p-3">
                        <div className="text-[10px] uppercase text-muted-foreground font-medium">
                            Aktif
                        </div>
                        <div className="text-lg font-bold">
                            {portfolio.activeCount}
                        </div>
                    </div>
                    <div className="rounded-xl border bg-card p-3">
                        <div className="text-[10px] uppercase text-muted-foreground font-medium">
                            Sisa pinjaman
                        </div>
                        <div className="text-lg font-bold text-amber-700">
                            {formatIdr(portfolio.sumRemainingActive)}
                        </div>
                    </div>
                    <div className="rounded-xl border bg-card p-3">
                        <div className="text-[10px] uppercase text-muted-foreground font-medium">
                            Pokok Aktif
                        </div>
                        <div className="text-lg font-bold">
                            {formatIdr(portfolio.sumPrincipalActive)}
                        </div>
                    </div>
                    <div className="rounded-xl border bg-card p-3">
                        <div className="text-[10px] uppercase text-muted-foreground font-medium">
                            Lunas / Macet
                        </div>
                        <div className="text-lg font-bold">
                            {portfolio.paidOffCount} /{' '}
                            {portfolio.defaultedCount}
                        </div>
                    </div>
                </div>
            )}
            <div className="grid lg:grid-cols-3 gap-6">
                <div className="lg:col-span-1 rounded-lg border bg-card p-4 space-y-3">
                    <h2 className="text-sm font-bold uppercase tracking-tight">
                        Pengajuan Kasbon
                    </h2>
                    <form onSubmit={handleSubmit} className="space-y-3">
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                                Karyawan
                            </Label>
                            <Select
                                value={form.employeeId}
                                onValueChange={(v) =>
                                    setForm({ ...form, employeeId: v })
                                }
                            >
                                <SelectTrigger className="h-9">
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
                        <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                                <Label className="text-xs font-semibold">
                                    Tanggal
                                </Label>
                                <Input
                                    type="date"
                                    value={form.date}
                                    onChange={(e) =>
                                        setForm({
                                            ...form,
                                            date: e.target.value,
                                        })
                                    }
                                    className="h-9"
                                />
                            </div>
                            <div className="space-y-1">
                                <Label className="text-xs font-semibold">
                                    Jumlah (Rp)
                                </Label>
                                <Input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={form.principalAmount}
                                    onChange={(e) =>
                                        setForm({
                                            ...form,
                                            principalAmount: e.target.value,
                                        })
                                    }
                                    className="h-9"
                                />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                                Tipe Pelunasan
                            </Label>
                            <Select
                                value={form.repaymentType}
                                onValueChange={(v) =>
                                    setForm({
                                        ...form,
                                        repaymentType:
                                            v as typeof form.repaymentType,
                                    })
                                }
                            >
                                <SelectTrigger className="h-9">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="INSTALLMENT">
                                        Cicilan per gajian
                                    </SelectItem>
                                    <SelectItem value="FULL_NEXT_MONTH">
                                        Lunas bulan depan
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        {form.repaymentType === 'INSTALLMENT' && (
                            <div className="space-y-1">
                                <Label className="text-xs font-semibold">
                                    Cicilan per gajian (Rp)
                                </Label>
                                <Input
                                    type="number"
                                    min="0"
                                    step="1"
                                    required
                                    value={form.installmentAmount}
                                    onChange={(e) =>
                                        setForm({
                                            ...form,
                                            installmentAmount: e.target.value,
                                        })
                                    }
                                    className="h-9"
                                />
                            </div>
                        )}
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                                Alasan
                            </Label>
                            <Textarea
                                rows={2}
                                value={form.reason}
                                onChange={(e) =>
                                    setForm({ ...form, reason: e.target.value })
                                }
                            />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                                Jaminan (opsional)
                            </Label>
                            <Input
                                value={form.collateralDescription}
                                onChange={(e) =>
                                    setForm({
                                        ...form,
                                        collateralDescription: e.target.value,
                                    })
                                }
                                placeholder="BPKB / STPK / dll"
                                className="h-9"
                            />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                                Foto jaminan (opsional)
                            </Label>
                            <Input
                                key={fileInputKey}
                                type="file"
                                accept="image/*,application/pdf"
                                className="h-9 text-xs"
                                onChange={(e) =>
                                    setCollateralFile(
                                        e.target.files?.[0] ?? null,
                                    )
                                }
                            />
                        </div>
                        <Button
                            type="submit"
                            size="sm"
                            disabled={!canSubmitLoan || isSubmitting}
                        >
                            {isSubmitting ? 'Menyimpan…' : 'Ajukan Kasbon'}
                        </Button>
                    </form>
                </div>

                <div className="lg:col-span-2 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-bold uppercase tracking-tight">
                            Daftar Kasbon
                        </h2>
                        <div className="flex items-center gap-2">
                            <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1 text-xs"
                            >
                                <a
                                    href={`/api/hrd/loans/export?status=${filterStatus}`}
                                >
                                    <Download className="h-3.5 w-3.5" /> Unduh CSV
                                </a>
                            </Button>
                            <Select
                                value={filterStatus}
                                onValueChange={(v) =>
                                    setFilterStatus(v as typeof filterStatus)
                                }
                            >
                                <SelectTrigger className="h-8 w-36 text-xs">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="ACTIVE">
                                        Aktif
                                    </SelectItem>
                                    <SelectItem value="PAID_OFF">
                                        Lunas
                                    </SelectItem>
                                    <SelectItem value="DEFAULTED">
                                        Macet
                                    </SelectItem>
                                    <SelectItem value="ALL">Semua</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <div className="rounded-lg border overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-muted/40 text-left">
                                <tr>
                                    <th className="p-2">No. Kasbon</th>
                                    <th className="p-2">Karyawan</th>
                                    <th className="p-2">Tanggal</th>
                                    <th className="p-2 text-right">Pokok</th>
                                    <th className="p-2 text-right">Sisa</th>
                                    <th className="p-2">Tipe</th>
                                    <th className="p-2">Status</th>
                                    <th className="p-2">Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading && (
                                    <tr>
                                        <td
                                            colSpan={8}
                                            className="p-4 text-center text-muted-foreground"
                                        >
                                            Memuat…
                                        </td>
                                    </tr>
                                )}
                                {!loading && loadError && (
                                    <tr>
                                        <td
                                            colSpan={8}
                                            role="alert"
                                            className="p-4 text-center text-destructive"
                                        >
                                            {loadError}{' '}
                                            <Button
                                                size="sm"
                                                variant="link"
                                                className="h-auto p-0"
                                                onClick={load}
                                            >
                                                Coba lagi
                                            </Button>
                                        </td>
                                    </tr>
                                )}
                                {!loading && !loadError && loans.length === 0 && (
                                    <tr>
                                        <td
                                            colSpan={8}
                                            className="p-4 text-center text-muted-foreground"
                                        >
                                            Belum ada kasbon
                                        </td>
                                    </tr>
                                )}
                                {loans.map((l) => (
                                    <Fragment key={l.id}>
                                        <tr className="border-t">
                                            <td className="p-2 font-mono text-xs">
                                                {l.loanNumber}
                                            </td>
                                            <td className="p-2">
                                                {l.employee.code} —{' '}
                                                {l.employee.name}
                                            </td>
                                            <td className="p-2 text-xs">
                                                {format(
                                                    new Date(l.date),
                                                    'dd MMM yyyy',
                                                    { locale: id },
                                                )}
                                            </td>
                                            <td className="p-2 text-right">
                                                {formatIdr(
                                                    toN(l.principalAmount),
                                                )}
                                            </td>
                                            <td className="p-2 text-right font-semibold">
                                                {formatIdr(
                                                    toN(l.remainingBalance),
                                                )}
                                            </td>
                                            <td className="p-2 text-xs">
                                                {l.repaymentType ===
                                                'INSTALLMENT'
                                                    ? `Cicilan ${formatIdr(toN(l.installmentAmount))}/gajian`
                                                    : 'Lunas bulan depan'}
                                            </td>
                                            <td className="p-2">
                                                <span
                                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${STATUS_BADGE[l.status]}`}
                                                >
                                                    {STATUS_LABEL[l.status] ?? l.status}
                                                </span>
                                            </td>
                                            <td className="p-2 space-x-1">
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-7 text-xs"
                                                    onClick={() =>
                                                        setExpandedId(
                                                            expandedId === l.id
                                                                ? null
                                                                : l.id,
                                                        )
                                                    }
                                                >
                                                    {expandedId === l.id
                                                        ? 'Tutup'
                                                        : 'Riwayat'}
                                                </Button>
                                                {l.status === 'ACTIVE' && (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-7 text-xs text-green-700"
                                                        onClick={() =>
                                                            openPayForm(l)
                                                        }
                                                    >
                                                        Bayar
                                                    </Button>
                                                )}
                                                {l.status === 'ACTIVE' && (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-7 text-xs text-red-600"
                                                        onClick={() =>
                                                            handleDefaulted(
                                                                l.id,
                                                                l.loanNumber,
                                                            )
                                                        }
                                                    >
                                                        Macet
                                                    </Button>
                                                )}
                                            </td>
                                        </tr>
                                        {expandedId === l.id && (
                                            <tr className="bg-muted/10">
                                                <td
                                                    colSpan={8}
                                                    className="p-3 text-xs"
                                                >
                                                    <div className="space-y-3">
                                                        {l.status ===
                                                            'ACTIVE' &&
                                                            (payForm.loanId ===
                                                            l.id ? (
                                                                <form
                                                                    onSubmit={
                                                                        handlePaySubmit
                                                                    }
                                                                    className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-3"
                                                                >
                                                                    <div className="space-y-1">
                                                                        <Label className="text-xs font-semibold">
                                                                            Jumlah
                                                                        </Label>
                                                                        <Input
                                                                            type="number"
                                                                            min="1"
                                                                            step="any"
                                                                            className="h-8 w-40"
                                                                            value={
                                                                                payForm.amount
                                                                            }
                                                                            onChange={(
                                                                                e,
                                                                            ) =>
                                                                                setPayForm(
                                                                                    {
                                                                                        ...payForm,
                                                                                        amount:
                                                                                            e
                                                                                                .target
                                                                                                .value,
                                                                                    },
                                                                                )
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-1">
                                                                        <Label className="text-xs font-semibold">
                                                                            Tanggal
                                                                        </Label>
                                                                        <Input
                                                                            type="date"
                                                                            className="h-8 w-40"
                                                                            value={
                                                                                payForm.date
                                                                            }
                                                                            onChange={(
                                                                                e,
                                                                            ) =>
                                                                                setPayForm(
                                                                                    {
                                                                                        ...payForm,
                                                                                        date: e
                                                                                            .target
                                                                                            .value,
                                                                                    },
                                                                                )
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-1">
                                                                        <Label className="text-xs font-semibold">
                                                                            Catatan
                                                                            (opsional)
                                                                        </Label>
                                                                        <Input
                                                                            className="h-8 w-56"
                                                                            placeholder="Misal: tunai 8 Agust"
                                                                            value={
                                                                                payForm.notes
                                                                            }
                                                                            onChange={(
                                                                                e,
                                                                            ) =>
                                                                                setPayForm(
                                                                                    {
                                                                                        ...payForm,
                                                                                        notes: e
                                                                                            .target
                                                                                            .value,
                                                                                    },
                                                                                )
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <Button
                                                                        type="submit"
                                                                        size="sm"
                                                                        className="h-8"
                                                                        disabled={
                                                                            isPaying
                                                                        }
                                                                    >
                                                                        {isPaying
                                                                            ? 'Menyimpan…'
                                                                            : 'Catat Pembayaran'}
                                                                    </Button>
                                                                    <Button
                                                                        type="button"
                                                                        size="sm"
                                                                        variant="ghost"
                                                                        className="h-8"
                                                                        onClick={() =>
                                                                            setPayForm(
                                                                                {
                                                                                    loanId: '',
                                                                                    amount: '',
                                                                                    date: '',
                                                                                    notes: '',
                                                                                },
                                                                            )
                                                                        }
                                                                    >
                                                                        Batal
                                                                    </Button>
                                                                </form>
                                                            ) : (
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    className="h-7 text-xs text-green-700"
                                                                    onClick={() =>
                                                                        openPayForm(
                                                                            l,
                                                                        )
                                                                    }
                                                                >
                                                                    Catat
                                                                    Pembayaran
                                                                </Button>
                                                            ))}
                                                        <p className="font-semibold">
                                                            Riwayat cicilan{' '}
                                                            {l.loanNumber}
                                                            {l.collateralDescription
                                                                ? ` · Jaminan: ${l.collateralDescription}`
                                                                : ''}
                                                            {l.collateralPhotoUrl ? (
                                                                <>
                                                                    {' · '}
                                                                    <a
                                                                        href={
                                                                            l.collateralPhotoUrl
                                                                        }
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="underline"
                                                                    >
                                                                        Lihat
                                                                        foto
                                                                    </a>
                                                                </>
                                                            ) : null}
                                                        </p>
                                                        {(l.payments?.length ??
                                                            0) === 0 && (
                                                            <p className="text-muted-foreground">
                                                                Belum ada
                                                                pembayaran
                                                            </p>
                                                        )}
                                                        {l.payments?.map(
                                                            (p) => (
                                                                <div
                                                                    key={p.id}
                                                                    className="flex justify-between border-b border-border/40 py-1"
                                                                >
                                                                    <span>
                                                                        {format(
                                                                            new Date(
                                                                                p.date,
                                                                            ),
                                                                            'dd MMM yyyy',
                                                                            {
                                                                                locale: id,
                                                                            },
                                                                        )}
                                                                        {p.notes
                                                                            ? ` — ${p.notes}`
                                                                            : ''}
                                                                    </span>
                                                                    <span className="font-medium">
                                                                        {formatIdr(
                                                                            toN(
                                                                                p.amount,
                                                                            ),
                                                                        )}
                                                                    </span>
                                                                </div>
                                                            ),
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
}
