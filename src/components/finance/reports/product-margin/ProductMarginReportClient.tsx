'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ProductMarginResult } from '@/lib/finance/product-margin';
import { ProductMarginSummary } from './ProductMarginSummary';
import { ProductMarginVariantTable } from './ProductMarginVariantTable';
import { ProductMarginGroupTable } from './ProductMarginGroupTable';
import { ProductMarginAdjustmentTable } from './ProductMarginAdjustmentTable';

export interface ProductMarginReportData extends ProductMarginResult {
    reconciliation: {
        incomeStatementRevenue: number;
        incomeStatementCogs: number;
        revenueDelta: number;
        cogsDelta: number;
        isBalanced: boolean;
    };
}

interface ProductMarginReportClientProps {
    data: ProductMarginReportData;
    fileSuffix: string;
}

export function ProductMarginReportClient({
    data,
    fileSuffix,
}: ProductMarginReportClientProps) {
    return (
        <div className="space-y-6">
            <ProductMarginSummary
                totals={data.totals}
                productTotals={data.productTotals}
                reconciliation={data.reconciliation}
            />
            <Tabs defaultValue="variant" className="space-y-4">
                <TabsList className="flex h-auto flex-wrap">
                    <TabsTrigger value="variant">
                        Per varian ({data.rows.length})
                    </TabsTrigger>
                    <TabsTrigger value="product">
                        Per produk ({data.groups.length})
                    </TabsTrigger>
                    <TabsTrigger value="bridge">Ke laba kotor</TabsTrigger>
                </TabsList>
                <TabsContent value="variant">
                    <ProductMarginVariantTable
                        rows={data.rows}
                        adjustments={data.adjustments}
                        fileSuffix={fileSuffix}
                    />
                </TabsContent>
                <TabsContent value="product">
                    <ProductMarginGroupTable groups={data.groups} />
                </TabsContent>
                <TabsContent value="bridge">
                    <ProductMarginAdjustmentTable
                        adjustments={data.adjustments}
                        productTotals={data.productTotals}
                        totals={data.totals}
                    />
                </TabsContent>
            </Tabs>
        </div>
    );
}
