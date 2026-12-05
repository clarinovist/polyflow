'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
    approveQueryRecipe,
    listQueryRecipes,
    listQueryRecipeTenants,
    rejectQueryRecipe,
    retireQueryRecipe,
} from '@/actions/admin/query-recipes';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Check,
    Database,
    Loader2,
    Pencil,
    Plus,
    Ban,
    X as XIcon,
} from 'lucide-react';
import { EMPTY_RECIPE, RecipeForm, type RecipeFormValue } from './recipe-form';
import { RecipeTestRun } from './recipe-test-run';
import { AUTO_REVIEWER } from '@/lib/bot/recipes/recipe-review-constants';

type Recipe = Awaited<ReturnType<typeof listQueryRecipes>>[number];

const STATUS_COLORS: Record<string, string> = {
    DRAFT: 'bg-gray-100 text-gray-700',
    PENDING_REVIEW: 'bg-yellow-100 text-yellow-800',
    APPROVED: 'bg-green-100 text-green-800',
    REJECTED: 'bg-red-100 text-red-800',
    RETIRED: 'bg-gray-100 text-gray-500',
};

function toFormValue(recipe: Recipe): RecipeFormValue {
    return {
        id: recipe.id,
        name: recipe.name,
        title: recipe.title,
        description: recipe.description,
        sqlTemplate: recipe.sqlTemplate,
        paramsJson: JSON.stringify(recipe.paramsSchema),
        requiredResource: recipe.requiredResource,
        sensitivity: recipe.sensitivity,
        maxRows: recipe.maxRows,
    };
}

export default function QueryRecipesPage() {
    const [recipes, setRecipes] = useState<Recipe[]>([]);
    const [tenants, setTenants] = useState<{ id: string; name: string }[]>([]);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState<RecipeFormValue | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [list, tenantList] = await Promise.all([
                listQueryRecipes(),
                listQueryRecipeTenants(),
            ]);
            setRecipes(list);
            setTenants(tenantList);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Gagal memuat resep.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    async function act(action: () => Promise<unknown>) {
        setError(null);
        try {
            await action();
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Aksi gagal.');
        }
    }

    const askNote = (label: string) => window.prompt(label) ?? undefined;

    return (
        <div className="space-y-4 p-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="flex items-center gap-2 text-xl font-semibold">
                        <Database className="h-5 w-5" /> Resep Query Asisten
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        SQL read-only yang ditinjau super-admin. Asisten hanya
                        memilih resep dan mengisi parameter.
                    </p>
                </div>
                <div className="flex gap-2">
                    <Link href="/admin/help/learning">
                        <Button variant="outline" size="sm">
                            Learning Queue
                        </Button>
                    </Link>
                    <Button size="sm" onClick={() => setEditing(EMPTY_RECIPE)}>
                        <Plus className="mr-1 h-3.5 w-3.5" /> Resep baru
                    </Button>
                </div>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {editing && (
                <RecipeForm
                    key={editing.id ?? 'new'}
                    initial={editing}
                    onCancel={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null);
                        void load();
                    }}
                />
            )}
            {loading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
            ) : recipes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    Belum ada resep.
                </p>
            ) : (
                recipes.map((recipe) => (
                    <Card key={recipe.id}>
                        <CardHeader className="pb-2">
                            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                                {recipe.title}
                                <code className="text-xs text-muted-foreground">
                                    {recipe.name}
                                </code>
                                <Badge className={STATUS_COLORS[recipe.status]}>
                                    {recipe.status}
                                </Badge>
                                <Badge variant="outline">
                                    {recipe.source === 'AUTO_LEARN'
                                        ? 'Usulan model'
                                        : 'Admin'}
                                </Badge>
                                {recipe.reviewedBy === AUTO_REVIEWER && (
                                    <Badge className="bg-blue-100 text-blue-800">
                                        Otomatis (JEV)
                                    </Badge>
                                )}
                                <Badge variant="outline">
                                    {recipe.requiredResource} ·{' '}
                                    {recipe.sensitivity} · v{recipe.version}
                                </Badge>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <p className="text-sm">{recipe.description}</p>
                            {recipe.sourceQuestion && (
                                <p className="text-xs text-muted-foreground">
                                    Pertanyaan asal: {recipe.sourceQuestion}
                                </p>
                            )}
                            <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">
                                {recipe.sqlTemplate}
                            </pre>
                            <p className="text-xs text-muted-foreground">
                                Parameter: {JSON.stringify(recipe.paramsSchema)}
                            </p>
                            {recipe.reviewNote && (
                                <p className="text-xs">
                                    Catatan review: {recipe.reviewNote}
                                </p>
                            )}
                            {recipe.status !== 'RETIRED' && (
                                <RecipeTestRun
                                    recipeId={recipe.id}
                                    tenants={tenants}
                                />
                            )}
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                        setEditing(toFormValue(recipe))
                                    }
                                >
                                    <Pencil className="mr-1 h-3.5 w-3.5" /> Ubah
                                </Button>
                                {recipe.status !== 'APPROVED' &&
                                    recipe.status !== 'RETIRED' && (
                                        <Button
                                            size="sm"
                                            onClick={() =>
                                                act(() =>
                                                    approveQueryRecipe(
                                                        recipe.id,
                                                        askNote(
                                                            'Catatan persetujuan (opsional)',
                                                        ),
                                                    ),
                                                )
                                            }
                                        >
                                            <Check className="mr-1 h-3.5 w-3.5" />{' '}
                                            Setujui
                                        </Button>
                                    )}
                                {recipe.status === 'PENDING_REVIEW' ||
                                recipe.status === 'DRAFT' ? (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                            act(() =>
                                                rejectQueryRecipe(
                                                    recipe.id,
                                                    askNote('Alasan penolakan'),
                                                ),
                                            )
                                        }
                                    >
                                        <XIcon className="mr-1 h-3.5 w-3.5" />{' '}
                                        Tolak
                                    </Button>
                                ) : null}
                                {recipe.status === 'APPROVED' && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                            act(() =>
                                                retireQueryRecipe(
                                                    recipe.id,
                                                    askNote(
                                                        'Alasan dipensiunkan',
                                                    ),
                                                ),
                                            )
                                        }
                                    >
                                        <Ban className="mr-1 h-3.5 w-3.5" />{' '}
                                        Pensiunkan
                                    </Button>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                ))
            )}
        </div>
    );
}
