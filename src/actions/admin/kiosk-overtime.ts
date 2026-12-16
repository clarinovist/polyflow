'use server';

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/lib/core/tenant';
import { prisma as db } from '@/lib/core/prisma';
import { BusinessRuleError, NotFoundError } from '@/lib/errors/errors';
import { checkKioskRateLimit } from '@/lib/hrd/kiosk-guard';
import { KioskOvertimeService } from '@/services/hrd/kiosk-overtime-service';
import {
    parseOvertimeInput,
    type OvertimeRequestInput,
} from '@/services/hrd/overtime-request-rules';
import { mapKioskError } from './attendance';

/**
 * Lembur dari kiosk publik (tanpa sesi): identitas = kode + PIN. Berbagi ember
 * rate limit dengan absen dan izin kiosk supaya bukan jalur baru menebak PIN.
 * Data balikan hanya {id, hours}; baris OvertimeRequest tidak dikembalikan.
 */

const RATE_LIMIT_MESSAGE =
    'Terlalu banyak percobaan. Coba lagi dalam beberapa menit.';
const CREATE_FAILED_MESSAGE =
    'Gagal mengirim pengajuan lembur. Silakan coba lagi.';
const INVALID_CREDENTIALS_MESSAGE = 'Data karyawan tidak lengkap';

type KioskOvertimeResponse = {
    success: boolean;
    data?: { id: string; hours: number };
    error?: string;
};

async function toUserMessage(error: unknown): Promise<string> {
    if (error instanceof BusinessRuleError || error instanceof NotFoundError) {
        return mapKioskError(error);
    }
    return CREATE_FAILED_MESSAGE;
}

export const kioskRequestOvertime = withTenant(
    async function kioskRequestOvertime(
        employeeCode: string,
        pin: string,
        input: OvertimeRequestInput,
    ): Promise<KioskOvertimeResponse> {
        try {
            if (!(await checkKioskRateLimit(employeeCode))) {
                return { success: false, error: RATE_LIMIT_MESSAGE };
            }
            if (typeof employeeCode !== 'string' || typeof pin !== 'string') {
                return { success: false, error: INVALID_CREDENTIALS_MESSAGE };
            }
            const safeInput = parseOvertimeInput(input);
            const data = await KioskOvertimeService.create(db, {
                employeeCode,
                pin,
                input: safeInput,
            });
            revalidatePath('/hrd/overtime');
            return { success: true, data };
        } catch (error) {
            return { success: false, error: await toUserMessage(error) };
        }
    },
);
