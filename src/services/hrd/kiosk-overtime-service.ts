import type { PrismaClient } from '@prisma/client';
import {
    assertCredentialShape,
    authenticateEmployee,
} from './kiosk-leave-service';
import { OvertimeRequestService } from './overtime-request-service';
import type { OvertimeRequestInput } from './overtime-request-rules';

export interface KioskOvertimeCreateInput {
    employeeCode: string;
    pin: string;
    input: OvertimeRequestInput;
}

/**
 * Pengajuan lembur dari kiosk publik: identitas = kode + PIN (sama dengan izin).
 * Urutan wajib: karyawan -> PIN -> baru input, supaya validasi tanggal/DB
 * tidak menjadi oracle bagi penebak PIN.
 */
export const KioskOvertimeService = {
    async create(
        db: PrismaClient,
        { employeeCode, pin, input }: KioskOvertimeCreateInput,
        now: Date = new Date(),
    ): Promise<{ id: string; hours: number }> {
        assertCredentialShape(employeeCode, pin);
        const employeeId = await authenticateEmployee(db, employeeCode, pin);
        const request = await OvertimeRequestService.create(db, {
            employeeId,
            input,
            source: 'KIOSK',
            now,
        });
        return { id: request.id, hours: request.hours.toNumber() };
    },
};
