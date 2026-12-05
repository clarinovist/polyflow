'use client';

import { useState } from 'react';
import { testRunQueryRecipe } from '@/actions/admin/query-recipes';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, Play } from 'lucide-react';

type TestRun = Awaited<ReturnType<typeof testRunQueryRecipe>>;

export function RecipeTestRun({
    recipeId,
    tenants,
}: {
    recipeId: string;
    tenants: { id: string; name: string }[];
}) {
    const [tenantId, setTenantId] = useState(tenants[0]?.id ?? '');
    const [paramsJson, setParamsJson] = useState('{}');
    const [running, setRunning] = useState(false);
    const [outcome, setOutcome] = useState<TestRun | null>(null);

    async function run() {
        setRunning(true);
        try {
            const params = JSON.parse(paramsJson || '{}') as Record<
                string,
                unknown
            >;
            setOutcome(await testRunQueryRecipe(recipeId, tenantId, params));
        } catch (error) {
            setOutcome({
                ok: false,
                error: error instanceof Error ? error.message : 'Test gagal.',
            });
        } finally {
            setRunning(false);
        }
    }

    return (
        <div className="space-y-2 rounded-md bg-muted/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
                <NativeSelect
                    value={tenantId}
                    onChange={(e) => setTenantId(e.target.value)}
                    className="w-56"
                >
                    {tenants.map((tenant) => (
                        <option key={tenant.id} value={tenant.id}>
                            {tenant.name}
                        </option>
                    ))}
                </NativeSelect>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={run}
                    disabled={running || !tenantId}
                >
                    {running ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                        <Play className="h-3.5 w-3.5" />
                    )}
                    Test (read-only, maks 20 baris)
                </Button>
            </div>
            <Textarea
                className="font-mono text-xs"
                rows={2}
                value={paramsJson}
                onChange={(e) => setParamsJson(e.target.value)}
                placeholder='{"dari":"2026-11-01"}'
            />
            {outcome && !outcome.ok && (
                <p className="text-sm text-destructive">{outcome.error}</p>
            )}
            {outcome?.ok && (
                <div className="overflow-x-auto">
                    <p className="mb-1 text-xs text-muted-foreground">
                        {outcome.result.rows.length} baris
                        {outcome.result.truncated ? ' (dipotong)' : ''}
                    </p>
                    <table className="w-full text-xs">
                        <thead>
                            <tr>
                                {outcome.result.columns.map((column) => (
                                    <th
                                        key={column}
                                        className="border-b px-2 py-1 text-left font-medium"
                                    >
                                        {column}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {outcome.result.rows.map((row, index) => (
                                <tr key={index}>
                                    {outcome.result.columns.map((column) => (
                                        <td
                                            key={column}
                                            className="border-b px-2 py-1"
                                        >
                                            {row[column]}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
