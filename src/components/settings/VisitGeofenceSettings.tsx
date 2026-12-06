'use client';

import { useEffect, useState, useTransition } from 'react';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import {
    getSalesVisitSettings,
    saveSalesVisitSettings,
} from '@/actions/admin/sales-visit-settings';
import type {
    VisitGeofenceConfig,
    VisitGeofenceMode,
} from '@/services/sales/visit-geofence';

const MODE_OPTIONS: {
    value: VisitGeofenceMode;
    label: string;
    description: string;
}[] = [
    {
        value: 'off',
        label: 'Mati',
        description:
            'Jarak dan akurasi tidak dicek. Koordinat GPS tetap wajib dan dicatat.',
    },
    {
        value: 'observe',
        label: 'Observasi',
        description:
            'Jarak dicatat. Kunjungan di luar radius tidak ditolak, tapi ditandai untuk review.',
    },
    {
        value: 'enforce',
        label: 'Tegakkan',
        description:
            'Check-in di luar radius atau dengan GPS lemah ditolak. Nyalakan setelah radius terbukti dari data observasi.',
    },
];

interface VisitGeofenceForm {
    mode: VisitGeofenceMode;
    radiusMeters: string;
    maxAccuracyMeters: string;
}

function toForm(config: VisitGeofenceConfig): VisitGeofenceForm {
    return {
        mode: config.mode,
        radiusMeters: String(config.radiusMeters),
        maxAccuracyMeters: String(config.maxAccuracyMeters),
    };
}

function toConfig(form: VisitGeofenceForm): VisitGeofenceConfig {
    return {
        mode: form.mode,
        radiusMeters: Number(form.radiusMeters),
        maxAccuracyMeters: Number(form.maxAccuracyMeters),
    };
}

export function VisitGeofenceSettingsPanel() {
    const [form, setForm] = useState<VisitGeofenceForm | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saving, startSaving] = useTransition();

    useEffect(() => {
        getSalesVisitSettings().then((result) => {
            if (result.success) {
                setForm(toForm(result.data));
            } else {
                setLoadFailed(true);
                toast.error(
                    result.error ?? 'Gagal memuat pengaturan lokasi kunjungan',
                );
            }
        });
    }, []);

    function handleSave(current: VisitGeofenceForm) {
        startSaving(async () => {
            const result = await saveSalesVisitSettings(toConfig(current));
            if (result.success) {
                toast.success('Pengaturan lokasi kunjungan disimpan');
            } else {
                toast.error(result.error ?? 'Gagal menyimpan pengaturan');
            }
        });
    }

    if (loadFailed) return null;
    if (!form) {
        return (
            <Card>
                <CardContent className="p-8 flex justify-center">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </CardContent>
            </Card>
        );
    }

    const modeOption = MODE_OPTIONS.find((o) => o.value === form.mode);

    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle>Lokasi kunjungan sales</CardTitle>
                <CardDescription>
                    Check-in sales wajib GPS. Jarak dihitung dari titik
                    koordinat toko customer; customer tanpa titik koordinat
                    tidak dicek jaraknya.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-2">
                    <Label htmlFor="visit-geofence-mode">Mode geofence</Label>
                    <select
                        id="visit-geofence-mode"
                        value={form.mode}
                        onChange={(e) =>
                            setForm({
                                ...form,
                                mode: e.target.value as VisitGeofenceMode,
                            })
                        }
                        className="h-9 w-full rounded-md border bg-background px-3 text-sm text-foreground"
                    >
                        {MODE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                    <p className="text-xs text-muted-foreground">
                        {modeOption?.description}
                    </p>
                    {form.mode === 'enforce' && (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            Radius yang salah akan memblokir check-in semua
                            sales. Pastikan radius sudah diuji di mode
                            Observasi.
                        </p>
                    )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="visit-geofence-radius">
                            Radius toko (meter)
                        </Label>
                        <Input
                            id="visit-geofence-radius"
                            type="number"
                            min={1}
                            inputMode="decimal"
                            value={form.radiusMeters}
                            onChange={(e) =>
                                setForm({
                                    ...form,
                                    radiusMeters: e.target.value,
                                })
                            }
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="visit-geofence-accuracy">
                            Akurasi GPS maks (meter)
                        </Label>
                        <Input
                            id="visit-geofence-accuracy"
                            type="number"
                            min={1}
                            inputMode="decimal"
                            value={form.maxAccuracyMeters}
                            onChange={(e) =>
                                setForm({
                                    ...form,
                                    maxAccuracyMeters: e.target.value,
                                })
                            }
                        />
                    </div>
                </div>
                <div className="flex justify-end">
                    <Button onClick={() => handleSave(form)} disabled={saving}>
                        {saving ? (
                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : (
                            <Save className="h-4 w-4 mr-2" />
                        )}
                        Simpan
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}
