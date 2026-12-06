'use client';

import { useState, useEffect, useCallback } from 'react';
import { CloudLightning, Loader2, Check, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { syncVisitLogsAction } from '@/actions/sales/visits';
import { toast } from 'sonner';
import {
    discardFailedVisits,
    readVisitQueue,
    writeVisitQueue,
    type VisitQueuePartition,
} from '@/lib/mobile/visit-offline-queue';
import { executeQueuedVisit } from '@/lib/mobile/sales-visit-offline-command';
import {
    hasUsableCoordinate,
    VISIT_OFFLINE_NO_GPS_MESSAGE,
} from '@/services/sales/visit-geofence';
import {
    trackMobileTaskEvent,
    trackTaskRetry,
} from '@/lib/analytics/mobile-task-events';

type VisitLog = {
    id: string;
    customerId: string;
    customerName: string;
    checkInTime: string;
    checkOutTime: string;
    durationSeconds: number;
    latitude: number;
    longitude: number;
    distance: number;
    notes: string;
    photoUrl?: string | null;
    synced?: boolean;
    retryCount?: number;
    isOutsideRoute?: boolean;
    extraReason?: string | null;
    clientVisitId?: string;
    routePlanItemId?: string | null;
    purpose?: string;
};

const MAX_RETRIES = 3;

function splitByGpsFix(logs: VisitLog[]) {
    return {
        withGps: logs.filter((log) =>
            hasUsableCoordinate(log.latitude, log.longitude),
        ),
        withoutGps: logs.filter(
            (log) => !hasUsableCoordinate(log.latitude, log.longitude),
        ),
    };
}

export function VisitSyncBanner({
    partition,
}: {
    partition: VisitQueuePartition;
}) {
    const [unsyncedLogs, setUnsyncedLogs] = useState<VisitLog[]>([]);
    const [isSyncing, setIsSyncing] = useState(false);
    const [isOnline, setIsOnline] = useState(true);
    const [failedCount, setFailedCount] = useState(0);

    const checkUnsyncedLogs = useCallback(() => {
        const logs = readVisitQueue(localStorage, partition) as VisitLog[];
        if (logs.length) {
            const unsynced = logs.filter((log) => log.synced === false);
            const failed = logs.filter(
                (log) =>
                    log.synced === false &&
                    (log.retryCount ?? 0) >= MAX_RETRIES,
            );
            setUnsyncedLogs(unsynced);
            setFailedCount(failed.length);
        } else {
            setUnsyncedLogs([]);
            setFailedCount(0);
        }
    }, [partition]);

    useEffect(() => {
        setIsOnline(navigator.onLine);

        const handleOnline = () => {
            setIsOnline(true);
            // Auto-retry when coming back online
            setTimeout(checkUnsyncedLogs, 500);
        };
        const handleOffline = () => setIsOnline(false);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        checkUnsyncedLogs();
        const interval = setInterval(checkUnsyncedLogs, 3000);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            clearInterval(interval);
        };
    }, [checkUnsyncedLogs]);

    const handleSync = async (retryLogs: VisitLog[] | null = null) => {
        const requested = retryLogs ?? unsyncedLogs;
        if (requested.length === 0) return;
        // Entries without a real GPS fix are refused here, never sent with invented coordinates.
        const { withGps: logsToSync, withoutGps } = splitByGpsFix(requested);
        if (withoutGps.length > 0) {
            markGpsMissing(withoutGps);
            toast.error(VISIT_OFFLINE_NO_GPS_MESSAGE);
        }
        if (logsToSync.length === 0) return;
        if (!isOnline) {
            toast.error(
                'Tidak ada koneksi internet. Aktifkan internet untuk sinkronisasi.',
            );
            return;
        }

        setIsSyncing(true);
        void trackTaskRetry('/field/sales', 'sales-field', 'visit-sync');
        try {
            const payload = logsToSync.map((log) => ({
                clientId: log.clientVisitId || log.id,
                customerId: log.customerId,
                checkInTime: log.checkInTime,
                checkOutTime: log.checkOutTime,
                durationSeconds: log.durationSeconds,
                latitude: log.latitude,
                longitude: log.longitude,
                distance: log.distance,
                notes: log.notes,
                photoUrl: log.photoUrl || null,
                isExtraCall: log.isOutsideRoute || false,
                extraReason: log.extraReason || undefined,
                routePlanItemId: log.routePlanItemId || undefined,
                purpose: log.purpose || undefined,
            }));

            const res =
                logsToSync.length === 1
                    ? await executeQueuedVisit(logsToSync[0])
                    : await syncVisitLogsAction(payload);
            if (res?.success && res.data?.results) {
                // Per-item reconciliation
                const serverResults = res.data.results as {
                    clientVisitId: string;
                    success: boolean;
                    visitId?: string;
                    error?: string;
                }[];
                const resultMap = new Map(
                    serverResults.map((r) => [r.clientVisitId, r]),
                );

                const logs = readVisitQueue(
                    localStorage,
                    partition,
                ) as VisitLog[];
                if (logs.length) {
                    const updated = logs.map((log) => {
                        const clientVisitId = log.clientVisitId || log.id;
                        const serverResult = resultMap.get(clientVisitId);
                        if (serverResult) {
                            if (serverResult.success) {
                                return { ...log, synced: true, retryCount: 0 };
                            }
                            // Per-item failure — increment retry count
                            return {
                                ...log,
                                retryCount: (log.retryCount ?? 0) + 1,
                            };
                        }
                        return log;
                    });
                    writeVisitQueue(localStorage, partition, updated);
                }

                const syncedCount = serverResults.filter(
                    (r) => r.success,
                ).length;
                const failedCount = serverResults.filter(
                    (r) => !r.success,
                ).length;
                if (failedCount > 0) {
                    void trackMobileTaskEvent(
                        'MOBILE_SYNC_FAILED',
                        '/field/sales',
                        {
                            portalId: 'sales-field',
                            taskType: 'visit-sync',
                            outcome: 'PARTIAL',
                        },
                    );
                    toast.warning(
                        `${syncedCount} sinkron, ${failedCount} gagal`,
                        {
                            description: serverResults.find((r) => !r.success)
                                ?.error,
                        },
                    );
                } else {
                    void trackMobileTaskEvent(
                        'MOBILE_SYNC_COMPLETED',
                        '/field/sales',
                        {
                            portalId: 'sales-field',
                            taskType: 'visit-sync',
                            outcome: 'SUCCESS',
                        },
                    );
                    toast.success(
                        `${syncedCount} kunjungan berhasil disinkronisasi!`,
                    );
                }
                checkUnsyncedLogs();
            } else {
                void trackMobileTaskEvent(
                    'MOBILE_SYNC_FAILED',
                    '/field/sales',
                    {
                        portalId: 'sales-field',
                        taskType: 'visit-sync',
                        outcome: 'SERVER',
                    },
                );
                markFailed(logsToSync);
                toast.error(
                    (res as { error?: string })?.error ||
                        'Gagal sinkronisasi data ke server',
                );
            }
        } catch (err) {
            void trackMobileTaskEvent('MOBILE_SYNC_FAILED', '/field/sales', {
                portalId: 'sales-field',
                taskType: 'visit-sync',
                outcome: 'NETWORK',
            });
            console.error(err);
            markFailed(logsToSync);
            toast.error('Gagal terhubung ke server untuk sinkronisasi.');
        } finally {
            setIsSyncing(false);
        }
    };

    const markFailed = (failedLogs: VisitLog[]) => {
        const logs = readVisitQueue(localStorage, partition) as VisitLog[];
        if (logs.length) {
            const failedIds = new Set(failedLogs.map((l) => l.id));
            const updated = logs.map((log) => {
                if (failedIds.has(log.id)) {
                    return { ...log, retryCount: (log.retryCount ?? 0) + 1 };
                }
                return log;
            });
            writeVisitQueue(localStorage, partition, updated);
            checkUnsyncedLogs();
        }
    };

    // Entries without GPS can never succeed, so they go straight to the failed state
    // where the existing Hapus action discards them.
    const markGpsMissing = (logs: VisitLog[]) => {
        const ids = new Set(logs.map((l) => l.id));
        const stored = readVisitQueue(localStorage, partition) as VisitLog[];
        writeVisitQueue(
            localStorage,
            partition,
            stored.map((log) =>
                ids.has(log.id) ? { ...log, retryCount: MAX_RETRIES } : log,
            ),
        );
        checkUnsyncedLogs();
    };

    const handleRetryFailed = () => {
        const logs = readVisitQueue(localStorage, partition) as VisitLog[];
        if (logs.length) {
            const retryable = logs.filter(
                (log) =>
                    log.synced === false && (log.retryCount ?? 0) < MAX_RETRIES,
            );
            if (retryable.length > 0) {
                handleSync(retryable);
            }
        }
    };

    const handleClearFailed = () => {
        if (!window.confirm('Hapus kunjungan yang gagal setelah batas retry?'))
            return;
        const logs = readVisitQueue(localStorage, partition) as VisitLog[];
        if (logs.length) {
            discardFailedVisits(localStorage, partition, MAX_RETRIES);
            checkUnsyncedLogs();
            toast.info(
                'Data kunjungan gagal disinkronisasi telah dibersihkan.',
            );
        }
    };

    if (unsyncedLogs.length === 0) return null;

    return (
        <div className="p-3.5 bg-amber-500/10 dark:bg-amber-500/5 border border-amber-500/30 rounded-2xl flex items-center justify-between gap-3 animate-in slide-in-from-top-3 duration-200">
            <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-full bg-amber-500/20 flex items-center justify-center shrink-0">
                    {failedCount > 0 ? (
                        <AlertTriangle className="h-4.5 w-4.5 text-red-500" />
                    ) : (
                        <CloudLightning className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400" />
                    )}
                </div>
                <div className="min-w-0">
                    <h4 className="font-bold text-xs text-amber-800 dark:text-amber-300">
                        {failedCount > 0
                            ? `${failedCount} kunjungan gagal sync`
                            : 'Sinkronisasi Tertunda'}
                    </h4>
                    <p className="text-xs text-amber-700/80 dark:text-amber-400/80 truncate">
                        Ada {unsyncedLogs.length} kunjungan belum disimpan di
                        server database.
                    </p>
                </div>
            </div>

            <div className="flex gap-1.5">
                {failedCount > 0 && (
                    <>
                        <Button
                            onClick={handleRetryFailed}
                            disabled={isSyncing || !isOnline}
                            size="sm"
                            variant="outline"
                            className="h-8 rounded-lg px-2 text-xs"
                        >
                            Coba Ulang
                        </Button>
                        <Button
                            onClick={handleClearFailed}
                            size="sm"
                            variant="ghost"
                            className="h-8 rounded-lg px-2 text-xs text-red-600"
                        >
                            Hapus
                        </Button>
                    </>
                )}
                <Button
                    onClick={() => handleSync()}
                    disabled={isSyncing}
                    size="sm"
                    className="h-8 rounded-lg px-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs active:scale-95 transition-transform"
                >
                    {isSyncing ? (
                        <>
                            <Loader2 className="h-3 w-3 animate-spin mr-1" />
                            Sync...
                        </>
                    ) : (
                        <>
                            <Check className="h-3 w-3 mr-1" />
                            Sync Now
                        </>
                    )}
                </Button>
            </div>
        </div>
    );
}
