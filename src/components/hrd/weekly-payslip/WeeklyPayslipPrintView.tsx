'use client';

import Link from 'next/link';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatIndonesianPrice } from '@/lib/utils/price-format';
import { formatQuantityExact } from '@/lib/utils/utils';
import type {
    WeeklyPayslipBonusLine,
    WeeklyPayslipRow,
    WeeklyPayslipView,
} from '@/services/hrd/weekly-payslip-view';

interface WeeklyPayslipPrintViewProps {
    slips: WeeklyPayslipView[];
    /** Aturan pembulatan aktif: baris "Pembulatan" dicetak di semua slip. */
    isRoundingOn: boolean;
    /** Tautan kembali ke rekap minggu yang sama. */
    backHref: string;
}

/** Satu lembar F4 (215 × 330 mm) memuat 3 × 3 slip. */
const SLIPS_PER_PAGE = 9;
/** Periode lebih dari seminggu (setelah cut off khusus): 3 × 2, supaya baris tidak terpotong. */
const LONG_SLIPS_PER_PAGE = 6;
const MAX_ROWS_IN_SMALL_SLIP = 7;

/**
 * Saat dicetak hanya area slip yang tampil. Tiap kelompok 9 slip (6 bila periodenya panjang) menjadi satu
 * lembar F4 berisi grid 3 × 3 dengan sel sama besar (garis potong lurus), lalu
 * pindah halaman. Aturan di sini tidak ber-layer sehingga mengalahkan utilitas
 * Tailwind; ukuran huruf dan jarak diperkecil hanya untuk cetak.
 */
const PRINT_STYLES = [
    '@media print {',
    '  body * { visibility: hidden; }',
    '  .weekly-slip-area, .weekly-slip-area * { visibility: visible; }',
    '  .weekly-slip-area { position: absolute; left: 0; top: 0; width: 100%; }',
    '  .weekly-slip-toolbar { display: none !important; }',
    '  @page { size: 215mm 330mm; margin: 7mm; }',
    '  .weekly-slip-page {',
    '    display: grid; margin: 0; gap: 3mm; height: 314mm;',
    '    grid-template-columns: repeat(3, minmax(0, 1fr));',
    '    grid-template-rows: repeat(3, minmax(0, 1fr));',
    '    break-after: page; page-break-after: always;',
    '  }',
    '  .weekly-slip-page-long { grid-template-rows: repeat(2, minmax(0, 1fr)); }',
    '  .weekly-slip-page:last-child { break-after: auto; page-break-after: auto; }',
    '  .weekly-slip { padding: 2mm; font-size: 8.5px; line-height: 1.2; border-radius: 0; }',
    '  .weekly-slip h2 { font-size: 10px; }',
    '  .weekly-slip .slip-head, .weekly-slip .slip-name { margin-bottom: 1mm; }',
    '  .weekly-slip .slip-summary { margin-top: 1mm; }',
    '  .weekly-slip .slip-small { font-size: 7.5px; }',
    '  .weekly-slip th, .weekly-slip td { padding: 0.3mm 0.8mm; }',
    '}',
    '.weekly-slip { break-inside: avoid; page-break-inside: avoid; }',
].join('\n');

function toPages(
    slips: WeeklyPayslipView[],
    slipsPerPage: number,
): WeeklyPayslipView[][] {
    const pageCount = Math.ceil(slips.length / slipsPerPage);
    return Array.from({ length: pageCount }, (_, index) =>
        slips.slice(index * slipsPerPage, (index + 1) * slipsPerPage),
    );
}

const EMPTY_AMOUNT = '–';
const DAILY_AMOUNT_LABELS = ['Per hari', 'Lembur', 'Nominal'];
const PIECE_AMOUNT_LABELS = ['Kg', 'Tarif', 'Nominal'];
const CELL = 'border border-black/60 px-1.5 py-1';

const dayFormat = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    timeZone: 'UTC',
});
const dateFormat = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
});
const periodFormat = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

function toDate(isoDate: string): Date {
    return new Date(isoDate + 'T00:00:00.000Z');
}

function money(amount: number): string {
    return formatIndonesianPrice(amount);
}

function DayCells({ row }: { row: WeeklyPayslipRow }) {
    const date = toDate(row.date);
    return (
        <>
            <td className={CELL}>
                {dayFormat.format(date)}
                {row.isLate && (
                    <span className="slip-small text-[10px]"> (telat)</span>
                )}
                {row.hasWage && row.note && (
                    <span className="slip-small block text-[10px]">
                        {row.note}
                    </span>
                )}
            </td>
            <td className={CELL}>{dateFormat.format(date)}</td>
        </>
    );
}

function DailyRow({ row }: { row: WeeklyPayslipRow }) {
    return (
        <tr>
            <DayCells row={row} />
            {row.hasWage ? (
                <>
                    <td className={CELL + ' text-right'}>
                        {money(row.dailyWage)}
                    </td>
                    <td className={CELL + ' text-right'}>
                        {money(row.overtimePay)}
                    </td>
                </>
            ) : (
                <td className={CELL + ' text-center italic'} colSpan={2}>
                    {row.note ?? EMPTY_AMOUNT}
                </td>
            )}
            <td className={CELL + ' text-right'}>{money(row.amount)}</td>
        </tr>
    );
}

/** Borongan: Per hari sama dengan Nominal dan Lembur selalu 0, jadi diganti Kg dan Tarif. */
function PieceRow({ row }: { row: WeeklyPayslipRow }) {
    return (
        <tr>
            <DayCells row={row} />
            {row.hasWage ? (
                <>
                    <td className={CELL + ' text-right'}>
                        {formatQuantityExact(row.quantityKg)}
                    </td>
                    <td className={CELL + ' text-right'}>
                        {row.ratePerKg === null
                            ? EMPTY_AMOUNT
                            : money(row.ratePerKg)}
                    </td>
                </>
            ) : (
                <td className={CELL + ' text-center italic'} colSpan={2}>
                    {row.note ?? EMPTY_AMOUNT}
                </td>
            )}
            <td className={CELL + ' text-right'}>{money(row.amount)}</td>
        </tr>
    );
}

function PayslipTable({ slip }: { slip: WeeklyPayslipView }) {
    const isPiece = slip.payType === 'PIECE';
    const amountLabels = isPiece ? PIECE_AMOUNT_LABELS : DAILY_AMOUNT_LABELS;
    // Ditambah kolom Hari dan Tanggal.
    const columnCount = amountLabels.length + 2;
    const Row = isPiece ? PieceRow : DailyRow;
    return (
        <table className="w-full border-collapse">
            <thead>
                <tr>
                    <th className={CELL + ' text-left'}>Hari</th>
                    <th className={CELL + ' text-left'}>Tanggal</th>
                    {amountLabels.map((label) => (
                        <th key={label} className={CELL + ' text-right'}>
                            {label}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {slip.rows.length === 0 && (
                    <tr>
                        <td
                            className={CELL + ' text-center'}
                            colSpan={columnCount}
                        >
                            Tidak ada catatan kehadiran
                        </td>
                    </tr>
                )}
                {slip.rows.map((row) => (
                    <Row key={row.date} row={row} />
                ))}
                {slip.attendanceBonus && (
                    <BonusRow
                        bonus={slip.attendanceBonus}
                        labelSpan={columnCount - 1}
                    />
                )}
            </tbody>
            <TotalFooter slip={slip} />
        </table>
    );
}

function BonusRow({
    bonus,
    labelSpan,
}: {
    bonus: WeeklyPayslipBonusLine;
    labelSpan: number;
}) {
    return (
        <tr>
            <td className={CELL + ' font-semibold'} colSpan={labelSpan}>
                PREMI HADIR
                {bonus.note && (
                    <span className="font-normal"> ({bonus.note})</span>
                )}
            </td>
            <td className={CELL + ' text-right'}>{money(bonus.amount)}</td>
        </tr>
    );
}

function TotalFooter({ slip }: { slip: WeeklyPayslipView }) {
    const isPiece = slip.payType === 'PIECE';
    return (
        <tfoot>
            <tr className="font-bold">
                <td className={CELL} colSpan={isPiece ? 2 : 4}>
                    Total
                </td>
                {isPiece && (
                    <>
                        <td className={CELL + ' text-right'}>
                            {formatQuantityExact(slip.totalKg)}
                        </td>
                        <td className={CELL} />
                    </>
                )}
                <td className={CELL + ' text-right'}>{money(slip.total)}</td>
            </tr>
        </tfoot>
    );
}

function SummaryLine({
    label,
    value,
    isStrong = false,
}: {
    label: string;
    value: string;
    isStrong?: boolean;
}) {
    return (
        <div
            className={
                'flex justify-between gap-4' + (isStrong ? ' font-bold' : '')
            }
        >
            <span>{label}</span>
            <span>{value}</span>
        </div>
    );
}

function PayslipCard({
    slip,
    isRoundingOn,
}: {
    slip: WeeklyPayslipView;
    isRoundingOn: boolean;
}) {
    return (
        <article
            aria-label={'Slip gaji ' + slip.employeeName}
            className="weekly-slip rounded-md border border-black/70 bg-white p-3 text-xs leading-tight text-black"
        >
            <header className="slip-head mb-2 flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold uppercase">Slip Gaji</h2>
                <span>
                    {periodFormat.format(toDate(slip.weekStart))} –{' '}
                    {periodFormat.format(toDate(slip.weekEnd))}
                </span>
            </header>
            <p className="slip-name mb-2">
                Nama: <strong>{slip.employeeName}</strong>{' '}
                <span className="text-black/60">({slip.employeeCode})</span>
            </p>
            <PayslipTable slip={slip} />
            <div className="slip-summary mt-2 space-y-0.5">
                <p className="font-semibold">Catatan:</p>
                {isRoundingOn && (
                    <SummaryLine
                        label="Pembulatan"
                        value={money(slip.roundedTotal)}
                    />
                )}
                <SummaryLine
                    label="Pot. BPJS"
                    value={
                        // Selain 0 selalu dicetak, supaya baris slip tetap
                        // berjumlah sama dengan gaji yang diterima.
                        slip.bpjsDeduction !== 0
                            ? money(slip.bpjsDeduction)
                            : EMPTY_AMOUNT
                    }
                />
                <SummaryLine
                    label="Pot. Kasbon"
                    value={
                        slip.loanDeduction !== 0
                            ? money(slip.loanDeduction)
                            : EMPTY_AMOUNT
                    }
                />
                <SummaryLine
                    label="Gaji yang diterima"
                    value={'Rp ' + money(slip.netPay)}
                    isStrong
                />
                {slip.loanBalance !== null && (
                    <SummaryLine
                        label="Sisa kasbon"
                        value={money(slip.loanBalance)}
                    />
                )}
            </div>
        </article>
    );
}

export function WeeklyPayslipPrintView({
    slips,
    isRoundingOn,
    backHref,
}: WeeklyPayslipPrintViewProps) {
    const pendingNames = slips
        .filter((slip) => slip.isLoanDeductionPending)
        .map((slip) => slip.employeeName);
    const isLongPeriod = slips.some(
        (slip) => slip.rows.length > MAX_ROWS_IN_SMALL_SLIP,
    );
    const slipsPerPage = isLongPeriod ? LONG_SLIPS_PER_PAGE : SLIPS_PER_PAGE;
    return (
        <>
            <style>{PRINT_STYLES}</style>
            {pendingNames.length > 0 && (
                <p
                    role="status"
                    className="weekly-slip-toolbar mb-4 text-sm text-amber-700"
                >
                    Potongan kasbon minggu ini belum dicatat untuk{' '}
                    {pendingNames.join(', ')}. Catat dulu di Gaji Mingguan bila
                    ingin dipotong.
                </p>
            )}
            <div className="weekly-slip-toolbar mb-4 flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    className="gap-1"
                    disabled={slips.length === 0}
                    onClick={() => window.print()}
                >
                    <Printer className="h-4 w-4" /> Cetak
                </Button>
                <Link
                    href={backHref}
                    className="text-sm font-medium text-primary hover:underline"
                >
                    Kembali ke Gaji Mingguan
                </Link>
                <span className="text-sm text-muted-foreground">
                    {slips.length} slip
                </span>
            </div>
            {slips.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    Tidak ada slip untuk minggu ini.
                </p>
            ) : (
                <div className="weekly-slip-area space-y-6">
                    {toPages(slips, slipsPerPage).map((pageSlips) => (
                        <section
                            key={pageSlips[0].employeeId}
                            className={
                                'weekly-slip-page grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3' +
                                (isLongPeriod ? ' weekly-slip-page-long' : '')
                            }
                        >
                            {pageSlips.map((slip) => (
                                <PayslipCard
                                    key={slip.employeeId}
                                    slip={slip}
                                    isRoundingOn={isRoundingOn}
                                />
                            ))}
                        </section>
                    ))}
                </div>
            )}
        </>
    );
}
