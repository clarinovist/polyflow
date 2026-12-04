import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { formatRupiah } from '@/lib/utils/utils';
import { formatMarginPercent } from '@/lib/finance/product-margin-format';
import type { MarginTotals } from '@/lib/finance/product-margin';

interface ProductMarginSummaryProps {
    totals: MarginTotals;
    productTotals: MarginTotals;
    reconciliation: {
        incomeStatementRevenue: number;
        incomeStatementCogs: number;
        revenueDelta: number;
        cogsDelta: number;
        isBalanced: boolean;
    };
}

function StatCard({
    label,
    value,
    hint,
}: {
    label: string;
    value: string;
    hint?: string;
}) {
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                    {label}
                </CardTitle>
            </CardHeader>
            <CardContent>
                <div className="text-2xl font-bold tabular-nums">{value}</div>
                {hint && (
                    <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
                )}
            </CardContent>
        </Card>
    );
}

export function ProductMarginSummary({
    totals,
    productTotals,
    reconciliation,
}: ProductMarginSummaryProps) {
    return (
        <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                    label="Pendapatan usaha"
                    value={formatRupiah(totals.revenue)}
                    hint="Sama dengan Total Pendapatan di Laba Rugi"
                />
                <StatCard
                    label="Total HPP"
                    value={formatRupiah(totals.cogs)}
                    hint="Sama dengan Total HPP di Laba Rugi"
                />
                <StatCard
                    label="Laba kotor"
                    value={formatRupiah(totals.margin)}
                    hint={`Margin ${formatMarginPercent(totals.marginPercent)}`}
                />
                <StatCard
                    label="Margin barang terjual"
                    value={formatRupiah(productTotals.margin)}
                    hint={`${formatMarginPercent(productTotals.marginPercent)} · sebelum retur & biaya HPP periode`}
                />
            </div>
            {reconciliation.isBalanced ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <CheckCircle2
                        className="h-4 w-4 text-emerald-600"
                        aria-hidden
                    />
                    Total laporan ini cocok dengan Laba Rugi untuk periode yang
                    sama.
                </p>
            ) : (
                <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" aria-hidden />
                    <AlertTitle>Total tidak cocok dengan Laba Rugi</AlertTitle>
                    <AlertDescription>
                        Selisih pendapatan{' '}
                        {formatRupiah(reconciliation.revenueDelta)} (Laba Rugi{' '}
                        {formatRupiah(reconciliation.incomeStatementRevenue)}),
                        selisih HPP {formatRupiah(reconciliation.cogsDelta)}{' '}
                        (Laba Rugi{' '}
                        {formatRupiah(reconciliation.incomeStatementCogs)}).
                        Hubungi tim Finance sebelum memakai angka ini.
                    </AlertDescription>
                </Alert>
            )}
        </div>
    );
}
