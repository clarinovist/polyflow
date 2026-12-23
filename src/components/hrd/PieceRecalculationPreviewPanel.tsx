import { Button } from '@/components/ui/button';
import { formatIndonesianPrice } from '@/lib/utils/price-format';
import { formatQuantityExact } from '@/lib/utils/utils';
import type {
    PieceRecalculationPreview,
    PieceRecalculationRow,
} from '@/services/hrd/piece-recalculation-service';

const dateFormat = new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

const HEADERS = [
    'Karyawan',
    'Tanggal',
    'Kg',
    'Upah sekarang',
    'Upah baru',
    'Selisih',
];

export function formatRupiahAmount(amount: number): string {
    return `Rp ${formatIndonesianPrice(amount)}`;
}

function formatDifference(before: number, after: number): string {
    const difference = Math.round((after - before) * 100) / 100;
    const sign = difference > 0 ? '+' : difference < 0 ? '-' : '';
    return sign + formatRupiahAmount(Math.abs(difference));
}

function MoneyCells({ before, after }: { before: number; after: number }) {
    return (
        <>
            <td className="p-3 text-right">{formatRupiahAmount(before)}</td>
            <td className="p-3 text-right">{formatRupiahAmount(after)}</td>
            <td className="p-3 text-right">
                {formatDifference(before, after)}
            </td>
        </>
    );
}

function ChangeHead() {
    return (
        <thead className="bg-muted/40">
            <tr>
                {HEADERS.map((header, index) => (
                    <th
                        key={header}
                        className={
                            'p-3 font-medium ' +
                            (index < 2 ? 'text-left' : 'text-right')
                        }
                    >
                        {header}
                    </th>
                ))}
            </tr>
        </thead>
    );
}

function ChangeRow({ row }: { row: PieceRecalculationRow }) {
    return (
        <tr className="border-t">
            <td className="p-3">
                {row.employeeName}{' '}
                <span className="text-muted-foreground">
                    ({row.employeeCode})
                </span>
            </td>
            <td className="p-3">
                {dateFormat.format(new Date(`${row.date}T00:00:00.000Z`))}
            </td>
            <td className="p-3 text-right">{formatQuantityExact(row.kg)}</td>
            <MoneyCells before={row.before} after={row.after} />
        </tr>
    );
}

function ChangeTable({ preview }: { preview: PieceRecalculationPreview }) {
    return (
        <div className="max-h-96 overflow-auto rounded-xl border">
            <table className="w-full text-sm">
                <ChangeHead />
                <tbody>
                    {preview.rows.map((row) => (
                        <ChangeRow
                            key={`${row.employeeId}:${row.date}`}
                            row={row}
                        />
                    ))}
                </tbody>
                <tfoot>
                    <tr className="border-t font-semibold">
                        <td className="p-3" colSpan={3}>
                            Total
                        </td>
                        <MoneyCells
                            before={preview.totalBefore}
                            after={preview.totalAfter}
                        />
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}

interface PreviewPanelProps {
    preview: PieceRecalculationPreview;
    isBusy: boolean;
    isApplying: boolean;
    onApply: () => void;
}

/** Dampak hitung ulang: hanya hari kerja yang upahnya berubah. */
export function PieceRecalculationPreviewPanel({
    preview,
    isBusy,
    isApplying,
    onApply,
}: PreviewPanelProps) {
    const hasChanges = preview.rows.length > 0;
    return (
        <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
                {preview.checkedCount} hari kerja operator diperiksa,{' '}
                {preview.rows.length} berubah.
                {preview.frozenCount > 0 &&
                    ` ${preview.frozenCount} catatan produksi tidak diubah karena biayanya sudah dikunci.`}
            </p>
            {hasChanges ? (
                <>
                    <ChangeTable preview={preview} />
                    <Button disabled={isBusy} onClick={onApply}>
                        {isApplying ? 'Menerapkan…' : 'Terapkan'}
                    </Button>
                </>
            ) : (
                <p className="text-sm">
                    Tidak ada upah yang berubah pada tanggal ini.
                </p>
            )}
        </div>
    );
}
