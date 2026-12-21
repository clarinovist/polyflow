'use server';

import { withTenant } from '@/lib/core/tenant';
import { prisma as db } from '@/lib/core/prisma';
import { requireEmployeeSession } from '@/lib/auth/employee-session';
import { AttendanceService } from '@/services/hrd/attendance-service';
import {
    isSelfServiceEnabled,
    parseGeofenceConfig,
    resolveGeofence,
} from '@/services/hrd/attendance-location';
import { readAttendanceSettings } from '@/services/hrd/attendance-settings-reader';
import { omitFaceFields } from '@/services/hrd/attendance-face-fields';
import { isFaceVerifySelfServiceEnabled } from '@/services/hrd/self-service-face-service';
import {
    captureFaceJobContext,
    scheduleSelfServiceFaceCheck,
} from '@/services/hrd/server-face-jobs';
import { describeFaceError } from '@/services/hrd/server-face-reference-service';
import { logger } from '@/lib/config/logger';
import { rateLimit } from '@/lib/api/rate-limit';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

const SELF_SERVICE_RATE_LIMIT = 10;
const SELF_SERVICE_RATE_WINDOW_MS = 5 * 60 * 1000;

async function getClientIp(): Promise<string> {
    const h = await headers();
    return (
        h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        h.get('x-real-ip') ||
        'unknown'
    );
}

/**
 * Cek wajah selfie dikerjakan server SETELAH absen sah, sebagai job lepas
 * (tidak ditunggu). Gagal menjadwalkan tidak boleh menggagalkan absen.
 */
async function scheduleServerFaceCheck(
    settings: Record<string, string | null | undefined>,
    employeeId: string,
    record: { id: string; clockInPhotoUrl: string | null },
): Promise<void> {
    const photoUrl = record.clockInPhotoUrl;
    if (!photoUrl || !isFaceVerifySelfServiceEnabled(settings)) return;
    try {
        scheduleSelfServiceFaceCheck(await captureFaceJobContext(), {
            record: { id: record.id, employeeId },
            photoUrl,
        });
    } catch (error) {
        logger.error('Schedule self-service face check failed', {
            module: 'SelfServiceAttendance',
            ...describeFaceError(error),
        });
    }
}

function mapError(error: unknown): string {
    const msg = (error as Error).message ?? '';
    // Pass-through known business errors with actionable messages
    if (msg.includes('belum diaktifkan') || msg.includes('belum lengkap')) {
        return msg;
    }
    if (msg.includes('tidak ditemukan') || msg.includes('tidak aktif')) {
        return msg;
    }
    if (msg.includes('belum menetapkan')) {
        return msg;
    }
    if (
        msg.includes('belum clock-out') ||
        msg.includes('Sudah absen') ||
        msg.includes('masih terbuka') ||
        msg.includes('koreksi HRD')
    ) {
        return msg;
    }
    if (msg.includes('Lokasi') || msg.includes('Akurasi')) {
        return msg;
    }
    if (msg.includes('Foto')) {
        return msg;
    }
    return 'Gagal memproses absensi. Silakan coba lagi.';
}

export const selfServiceClockIn = withTenant(async function selfServiceClockIn(
    clockInPhotoUrl: string,
    locationEvidence: { latitude: number; longitude: number; accuracy: number },
    /** Tidak dipakai: wajah dihitung server. Parameter dipertahankan untuk klien lama yang masih mengirimnya. */
    _face?: unknown,
) {
    try {
        const session = await requireEmployeeSession();
        if (!session) return { success: false, error: 'Unauthorized' };

        const ip = await getClientIp();
        const { success: rateOk } = rateLimit(
            `self-attendance:${ip}:${session.employeeId}`,
            SELF_SERVICE_RATE_LIMIT,
            SELF_SERVICE_RATE_WINDOW_MS,
        );
        if (!rateOk) {
            return {
                success: false,
                error: 'Terlalu banyak percobaan. Coba lagi dalam beberapa menit.',
            };
        }

        const settings = await readAttendanceSettings(db);

        if (!isSelfServiceEnabled(settings)) {
            return {
                success: false,
                error: 'Self-service absensi belum diaktifkan oleh HRD',
            };
        }

        const geoConfig = parseGeofenceConfig(settings);
        if (geoConfig && !locationEvidence) {
            return {
                success: false,
                error: 'Lokasi wajib untuk absensi',
            };
        }

        const result = await AttendanceService.clockInSelfService(
            db,
            {
                employeeId: session.employeeId,
                clockInPhotoUrl,
                locationEvidence,
            },
            settings,
        );
        // Penanda untuk HRD, dihitung di server tanpa menunggu; absen sudah sah.
        await scheduleServerFaceCheck(settings, session.employeeId, result);

        revalidatePath('/my/absensi');
        revalidatePath('/hrd/attendance');
        // Hasil cocok-wajah tidak boleh sampai ke karyawan.
        return { success: true, data: omitFaceFields(result) };
    } catch (error) {
        return { success: false, error: mapError(error) };
    }
});

export const selfServiceClockOut = withTenant(
    async function selfServiceClockOut(
        locationEvidence: {
            latitude: number;
            longitude: number;
            accuracy: number;
        },
        clockOutPhotoUrl?: string,
        /** Tidak dipakai (klien lama); absen pulang tidak dicek wajah. */
        _face?: unknown,
    ) {
        try {
            const session = await requireEmployeeSession();
            if (!session) return { success: false, error: 'Unauthorized' };

            const ip = await getClientIp();
            const { success: rateOk } = rateLimit(
                `self-attendance:${ip}:${session.employeeId}`,
                SELF_SERVICE_RATE_LIMIT,
                SELF_SERVICE_RATE_WINDOW_MS,
            );
            if (!rateOk) {
                return {
                    success: false,
                    error: 'Terlalu banyak percobaan. Coba lagi dalam beberapa menit.',
                };
            }

            const settings = await readAttendanceSettings(db);

            if (!isSelfServiceEnabled(settings)) {
                return {
                    success: false,
                    error: 'Self-service absensi belum diaktifkan oleh HRD',
                };
            }

            const result = await AttendanceService.clockOutSelfService(
                db,
                {
                    employeeId: session.employeeId,
                    clockOutPhotoUrl,
                    locationEvidence,
                },
                settings,
            );

            revalidatePath('/my/absensi');
            revalidatePath('/hrd/attendance');
            return { success: true, data: omitFaceFields(result) };
        } catch (error) {
            return { success: false, error: mapError(error) };
        }
    },
);

export const getMyGeofenceInfo = withTenant(async function getMyGeofenceInfo() {
    try {
        const session = await requireEmployeeSession();
        if (!session) return { success: false, error: 'Unauthorized' };

        const settings = await readAttendanceSettings(db);
        const resolution = resolveGeofence(settings);

        return {
            success: true,
            data: {
                selfServiceEnabled: isSelfServiceEnabled(settings),
                geofence:
                    resolution.kind === 'active' ? resolution.config : null,
                configInvalid: resolution.kind === 'invalid',
            },
        };
    } catch {
        return { success: false, error: 'Gagal memuat konfigurasi absensi' };
    }
});

export const getMyTodayAttendance = withTenant(
    async function getMyTodayAttendance() {
        try {
            const session = await requireEmployeeSession();
            if (!session) return { success: false, error: 'Unauthorized' };

            const status = await AttendanceService.getMyTodayStatus(
                db,
                session.employeeId,
            );

            return {
                success: true,
                data: {
                    ...status,
                    record: status.record
                        ? omitFaceFields(status.record)
                        : null,
                },
            };
        } catch (error) {
            return {
                success: false,
                error:
                    (error as Error).message ?? 'Gagal memuat status absensi',
            };
        }
    },
);
