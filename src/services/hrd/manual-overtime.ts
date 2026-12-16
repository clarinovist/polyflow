/**
 * Lembur mode MANUAL: jam lembur yang disetujui HRD per tanggal dibagikan ke record
 * absensi tanggal itu. Modul murni tanpa akses DB.
 *
 * Jam dibayar per record = min(sisa jam disetujui tanggal itu, jam lembur absensi
 * record). Upahnya diskalakan dari upah lembur tersimpan record, jadi tarifnya sama
 * persis dengan mode AUTO dan hasil MANUAL tidak pernah melebihi AUTO.
 * Urutan pemakaian dalam satu tanggal: shift pertama dulu, lalu sesi kedua
 * (isOvertimeShift), masing-masing menurut jam masuk.
 *
 * Plan: docs/plan/2026-12-16-pengajuan-lembur.md (lokal).
 */

import { round2 } from './payroll-monthly-math';

export interface OvertimeAllocationRecord {
    /** Tanggal kerja 'YYYY-MM-DD'. */
    dateKey: string;
    isOvertimeShift: boolean;
    clockInAt: Date | null;
    /** Jam lembur menurut absensi (kelebihan dari jam shift). */
    overtimeHours: number;
    /** Upah lembur tersimpan untuk jam lembur di atas. */
    overtimeEarnings: number;
}

export interface ManualOvertimePay {
    hours: number;
    earnings: number;
}

export const NO_OVERTIME_PAY: ManualOvertimePay = Object.freeze({
    hours: 0,
    earnings: 0,
});

const NO_CLOCK_IN = Number.MAX_SAFE_INTEGER;

function clockInTime(record: OvertimeAllocationRecord): number {
    return record.clockInAt?.getTime() ?? NO_CLOCK_IN;
}

function compareRecords(
    a: OvertimeAllocationRecord,
    b: OvertimeAllocationRecord,
): number {
    if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
    if (a.isOvertimeShift !== b.isOvertimeShift) {
        return a.isOvertimeShift ? 1 : -1;
    }
    return clockInTime(a) - clockInTime(b);
}

function payFor(
    record: OvertimeAllocationRecord,
    availableHours: number,
): ManualOvertimePay {
    const hours = Math.min(availableHours, record.overtimeHours);
    if (hours <= 0 || record.overtimeHours <= 0) return NO_OVERTIME_PAY;
    return {
        hours: round2(hours),
        earnings: round2(
            (record.overtimeEarnings * hours) / record.overtimeHours,
        ),
    };
}

/**
 * Upah lembur MANUAL per record, sejajar dengan urutan `records`.
 * Tanggal tanpa jam disetujui menghasilkan 0.
 */
export function allocateManualOvertime(
    records: readonly OvertimeAllocationRecord[],
    approvedHoursByDate: ReadonlyMap<string, number>,
): ManualOvertimePay[] {
    const order = records
        .map((record, index) => ({ record, index }))
        .sort((a, b) => compareRecords(a.record, b.record));

    const usedByDate = new Map<string, number>();
    const payByIndex = new Map<number, ManualOvertimePay>();
    for (const { record, index } of order) {
        const approved = approvedHoursByDate.get(record.dateKey) ?? 0;
        const used = usedByDate.get(record.dateKey) ?? 0;
        const pay = payFor(record, round2(approved - used));
        usedByDate.set(record.dateKey, round2(used + pay.hours));
        payByIndex.set(index, pay);
    }
    return records.map((_, index) => payByIndex.get(index) ?? NO_OVERTIME_PAY);
}

/** Jumlah jam disetujui per tanggal kerja ('YYYY-MM-DD'). */
export function sumHoursByDate(
    rows: readonly { workDate: Date; hours: number }[],
): Map<string, number> {
    const totals = new Map<string, number>();
    for (const row of rows) {
        const key = row.workDate.toISOString().slice(0, 10);
        totals.set(key, round2((totals.get(key) ?? 0) + row.hours));
    }
    return totals;
}
