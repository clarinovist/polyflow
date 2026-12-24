'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import {
    getProrateNewEmployeeSetting,
    updateProrateNewEmployeeSetting,
} from '@/actions/hrd/payroll-monthly';

type SettingState =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; isEnabled: boolean; canEdit: boolean };

const TITLE = 'Prorata karyawan baru';
const LOAD_ERROR = 'Gagal memuat pengaturan prorata';
const SAVE_ERROR = 'Gagal menyimpan pengaturan prorata';

function errorMessage(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
}

async function fetchSettingState(): Promise<SettingState> {
    try {
        const res = await getProrateNewEmployeeSetting();
        if (!res.success || !res.data) {
            const message = res.success ? LOAD_ERROR : res.error || LOAD_ERROR;
            return { kind: 'error', message };
        }
        return { kind: 'ready', ...res.data };
    } catch (err) {
        return { kind: 'error', message: errorMessage(err, LOAD_ERROR) };
    }
}

function useProrateSetting() {
    const [state, setState] = useState<SettingState>({ kind: 'loading' });
    const [isSaving, setIsSaving] = useState(false);

    const load = useCallback(async () => {
        setState({ kind: 'loading' });
        setState(await fetchSettingState());
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const save = async (isEnabled: boolean) => {
        setIsSaving(true);
        try {
            const res = await updateProrateNewEmployeeSetting({ isEnabled });
            if (!res.success) throw new Error(res.error || SAVE_ERROR);
            setState((prev) =>
                prev.kind === 'ready' ? { ...prev, isEnabled } : prev,
            );
            toast.success(
                isEnabled
                    ? 'Prorata karyawan baru diaktifkan'
                    : 'Prorata karyawan baru dimatikan',
            );
        } catch (err) {
            toast.error(errorMessage(err, SAVE_ERROR));
        } finally {
            setIsSaving(false);
        }
    };

    return { state, isSaving, load, save };
}

export function ProrateNewEmployeeCard() {
    const switchId = useId();
    const { state, isSaving, load, save } = useProrateSetting();

    return (
        <Card className="gap-3 py-4">
            <CardHeader className="px-4">
                <div className="flex items-center justify-between gap-4">
                    <CardTitle className="text-sm">
                        <label htmlFor={switchId}>{TITLE}</label>
                    </CardTitle>
                    {state.kind === 'ready' && (
                        <Switch
                            id={switchId}
                            aria-label={TITLE}
                            checked={state.isEnabled}
                            disabled={!state.canEdit || isSaving}
                            onCheckedChange={save}
                        />
                    )}
                </div>
                <CardDescription className="text-xs">
                    Gaji pokok dipotong untuk hari kerja (Senin–Sabtu) sebelum
                    tanggal masuk karyawan. Slip draft yang sudah ada perlu
                    dihitung ulang agar mengikuti pengaturan ini.
                </CardDescription>
            </CardHeader>
            <CardContent className="px-4 text-xs text-muted-foreground">
                {state.kind === 'loading' && <p>Memuat pengaturan…</p>}
                {state.kind === 'error' && (
                    <p role="alert" className="text-destructive">
                        {state.message}{' '}
                        <Button
                            type="button"
                            size="sm"
                            variant="link"
                            className="h-auto p-0"
                            onClick={load}
                        >
                            Coba lagi
                        </Button>
                    </p>
                )}
                {state.kind === 'ready' && !state.canEdit && (
                    <p>Hanya admin atau HRD yang dapat mengubah.</p>
                )}
            </CardContent>
        </Card>
    );
}
