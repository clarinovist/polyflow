import { formatQuantity, formatRupiah } from '@/lib/utils/utils';
import {
    formatSignedQuantity,
    formatSignedRupiah,
    signedToneClass,
} from './inventory-adjustment-format';
import type {
    InventoryAdjustmentRecapSummary,
    InventoryAdjustmentUnitSummary,
} from './inventory-adjustment-recap';

function SummaryCard({
    label,
    value,
    tone,
    hint,
}: {
    label: string;
    value: string;
    tone?: string;
    hint?: string;
}) {
    return (
        <div className="rounded-lg border bg-muted/20 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {label}
            </p>
            <p className={`mt-1 text-lg font-bold ${tone ?? ''}`}>{value}</p>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
    );
}

function UnitSummaryTable({
    units,
}: {
    units: readonly InventoryAdjustmentUnitSummary[];
}) {
    return (
        <div className="min-w-0 overflow-x-auto rounded-lg border">
            <table
                className="w-full text-sm"
                aria-label="Ringkasan qty per satuan"
            >
                <thead className="bg-muted/30 text-xs text-muted-foreground">
                    <tr>
                        <th className="px-3 py-2 text-left font-medium">
                            Satuan
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                            Qty lebih
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                            Qty kurang
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                            Qty bersih
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                            Produk
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {units.map((unit) => (
                        <tr key={unit.unit} className="border-t">
                            <td className="px-3 py-1.5 font-medium">
                                {unit.unit}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono text-emerald-600">
                                +{formatQuantity(unit.qtyGain)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono text-red-600">
                                −{formatQuantity(unit.qtyLoss)}
                            </td>
                            <td
                                className={`px-3 py-1.5 text-right font-mono font-semibold ${signedToneClass(unit.qtyNet)}`}
                            >
                                {formatSignedQuantity(unit.qtyNet, unit.unit)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono">
                                {unit.productCount}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export function InventoryAdjustmentRecapSummaryPanel({
    summary,
    units,
}: {
    summary: InventoryAdjustmentRecapSummary;
    units: readonly InventoryAdjustmentUnitSummary[];
}) {
    const top = summary.topContributor;
    return (
        <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <SummaryCard
                    label="Selisih lebih"
                    value={formatRupiah(summary.totalGain)}
                    tone="text-emerald-600"
                />
                <SummaryCard
                    label="Selisih kurang"
                    value={formatRupiah(summary.totalLoss)}
                    tone="text-red-600"
                />
                <SummaryCard
                    label="Bersih ke laba"
                    value={formatSignedRupiah(summary.net)}
                    tone={signedToneClass(summary.net)}
                    hint={`${summary.productCount} produk · ${summary.eventCount} kejadian`}
                />
                <SummaryCard
                    label="Produk naik-turun"
                    value={`${summary.mixedCount} produk`}
                    tone={summary.mixedCount > 0 ? 'text-amber-600' : undefined}
                    hint={`${summary.valueMismatchCount} di antaranya nilai ≠ qty`}
                />
            </div>
            <UnitSummaryTable units={units} />
            {top && (
                <p className="text-sm text-muted-foreground">
                    Penyumbang bersih terbesar:{' '}
                    <span className="font-medium text-foreground">
                        {top.productName}
                        {top.variantName !== top.productName &&
                            ` · ${top.variantName}`}
                    </span>{' '}
                    (
                    <span className={signedToneClass(top.amountNet)}>
                        {formatSignedRupiah(top.amountNet)}
                    </span>
                    )
                </p>
            )}
        </div>
    );
}
