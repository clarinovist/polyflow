'use client';

import { useState } from 'react';
import { saveQueryRecipe } from '@/actions/admin/query-recipes';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Loader2 } from 'lucide-react';

export type RecipeFormValue = {
    id?: string;
    name: string;
    title: string;
    description: string;
    sqlTemplate: string;
    paramsJson: string;
    requiredResource: string;
    sensitivity: string;
    maxRows: number;
};

export const EMPTY_RECIPE: RecipeFormValue = {
    name: '',
    title: '',
    description: '',
    sqlTemplate: 'SELECT ...\nFROM "SalesOrder"\nWHERE "orderDate" >= :dari',
    paramsJson:
        '[{"name":"dari","type":"date","label":"Tanggal mulai","required":true}]',
    requiredResource: '/sales/orders',
    sensitivity: 'normal',
    maxRows: 50,
};

const SENSITIVITIES = ['normal', 'financial', 'personal', 'restricted'];

export function RecipeForm({
    initial,
    onSaved,
    onCancel,
}: {
    initial: RecipeFormValue;
    onSaved: () => void;
    onCancel: () => void;
}) {
    const [value, setValue] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [issues, setIssues] = useState<string[]>([]);
    const set = (patch: Partial<RecipeFormValue>) =>
        setValue((prev) => ({ ...prev, ...patch }));

    async function submit() {
        setSaving(true);
        setIssues([]);
        try {
            let params: unknown;
            try {
                params = JSON.parse(value.paramsJson || '[]');
            } catch {
                setIssues(['Parameter harus JSON array yang valid.']);
                return;
            }
            const { validation } = await saveQueryRecipe(
                {
                    name: value.name,
                    title: value.title,
                    description: value.description,
                    sqlTemplate: value.sqlTemplate,
                    params,
                    requiredResource: value.requiredResource,
                    sensitivity: value.sensitivity,
                    maxRows: Number(value.maxRows),
                },
                value.id,
            );
            if (validation.ok) onSaved();
            else
                setIssues([
                    'Tersimpan, tetapi belum bisa disetujui:',
                    ...validation.issues,
                ]);
        } catch (error) {
            setIssues([
                error instanceof Error
                    ? error.message
                    : 'Gagal menyimpan resep.',
            ]);
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="space-y-3 rounded-md border p-4">
            <div className="grid gap-3 md:grid-cols-2">
                <Input
                    placeholder="nama_resep"
                    value={value.name}
                    onChange={(e) => set({ name: e.target.value })}
                />
                <Input
                    placeholder="Judul"
                    value={value.title}
                    onChange={(e) => set({ title: e.target.value })}
                />
                <Input
                    placeholder="/resource/yang/dibutuhkan"
                    value={value.requiredResource}
                    onChange={(e) => set({ requiredResource: e.target.value })}
                />
                <div className="flex gap-2">
                    <NativeSelect
                        value={value.sensitivity}
                        onChange={(e) => set({ sensitivity: e.target.value })}
                    >
                        {SENSITIVITIES.map((s) => (
                            <option key={s} value={s}>
                                {s}
                            </option>
                        ))}
                    </NativeSelect>
                    <Input
                        type="number"
                        min={1}
                        max={200}
                        value={value.maxRows}
                        onChange={(e) =>
                            set({ maxRows: Number(e.target.value) })
                        }
                        className="w-28"
                    />
                </div>
            </div>
            <Textarea
                placeholder="Deskripsi: kapan asisten memakai resep ini"
                value={value.description}
                onChange={(e) => set({ description: e.target.value })}
                rows={2}
            />
            <Textarea
                className="font-mono text-xs"
                value={value.sqlTemplate}
                onChange={(e) => set({ sqlTemplate: e.target.value })}
                rows={10}
            />
            <Textarea
                className="font-mono text-xs"
                value={value.paramsJson}
                onChange={(e) => set({ paramsJson: e.target.value })}
                rows={3}
            />
            <p className="text-xs text-muted-foreground">
                Hanya SELECT/WITH satu statement. Parameter ditulis :nama dan
                dideklarasikan di JSON (type: date | int | number | string).
                Setiap perubahan membatalkan persetujuan.
            </p>
            {issues.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
                    {issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                    ))}
                </ul>
            )}
            <div className="flex gap-2">
                <Button size="sm" onClick={submit} disabled={saving}>
                    {saving && (
                        <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                    )}{' '}
                    Simpan
                </Button>
                <Button size="sm" variant="ghost" onClick={onCancel}>
                    Batal
                </Button>
            </div>
        </div>
    );
}
