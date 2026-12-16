/**
 * Aturan input pengajuan lembur (modul murni, tanpa DB): bentuk payload, jam,
 * keterangan, dan rentang tanggal per sumber pengajuan.
 * Plan: docs/plan/2026-12-16-pengajuan-lembur.md (lokal).
 */

import type { OvertimeRequestSource } from '@prisma/client';
import { BusinessRuleError } from '@/lib/errors/errors';

export interface OvertimeRequestInput {
    /** Tanggal kerja 'YYYY-MM-DD' (WIB). */
    workDate: string;
    hours: number;
    note?: string;
}

export const MIN_OVERTIME_HOURS = 0.5;
export const MAX_OVERTIME_HOURS = 12;
export const OVERTIME_HOURS_STEP = 0.5;
export const MAX_OVERTIME_NOTE_LENGTH = 200;

/**
 * Rentang tanggal relatif terhadap hari ini (WIB). Karyawan boleh mengajukan
 * lembur kemarin yang lupa diajukan; HRD dibatasi 31 hari ke belakang karena
 * minggu gajian lama belum punya kunci dan slipnya mungkin sudah dibayar.
 */
export const OVERTIME_DATE_WINDOW: Record<
    OvertimeRequestSource,
    { daysBack: number; daysAhead: number }
> = {
    KIOSK: { daysBack: 1, daysAhead: 7 },
    SELF_SERVICE: { daysBack: 1, daysAhead: 7 },
    HRD: { daysBack: 31, daysAhead: 31 },
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INVALID_INPUT_MESSAGE = 'Data pengajuan lembur tidak valid';
const MS_PER_DAY = 86_400_000;

/** Whitelist 3 field dari payload client yang tidak tepercaya. */
export function parseOvertimeInput(raw: unknown): OvertimeRequestInput {
    if (typeof raw !== 'object' || raw === null) {
        throw new BusinessRuleError(INVALID_INPUT_MESSAGE);
    }
    const { workDate, hours, note } = raw as Record<string, unknown>;
    if (
        typeof workDate !== 'string' ||
        typeof hours !== 'number' ||
        (note !== undefined && typeof note !== 'string')
    ) {
        throw new BusinessRuleError(INVALID_INPUT_MESSAGE);
    }
    return { workDate, hours, note };
}

export function isCalendarDate(value: string): boolean {
    if (!DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.toISOString().slice(0, 10) === value;
}

export function shiftDate(date: string, days: number): string {
    const base = new Date(`${date}T00:00:00.000Z`).getTime();
    return new Date(base + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function toUtcMidnight(date: string): Date {
    return new Date(`${date}T00:00:00.000Z`);
}

export function formatHours(hours: number): string {
    return `${hours.toLocaleString('id-ID', { maximumFractionDigits: 2 })} jam`;
}

function validateHours(hours: number): number {
    const steps = hours / OVERTIME_HOURS_STEP;
    if (
        !Number.isFinite(hours) ||
        hours < MIN_OVERTIME_HOURS ||
        hours > MAX_OVERTIME_HOURS ||
        Math.abs(steps - Math.round(steps)) > 1e-9
    ) {
        throw new BusinessRuleError(
            `Jam lembur harus ${formatHours(MIN_OVERTIME_HOURS)} sampai ${formatHours(MAX_OVERTIME_HOURS)}, kelipatan setengah jam`,
        );
    }
    return hours;
}

export function normalizeOvertimeNote(note: unknown): string | null {
    const trimmed = typeof note === 'string' ? note.trim() : '';
    if (trimmed.length > MAX_OVERTIME_NOTE_LENGTH) {
        throw new BusinessRuleError(
            `Keterangan maksimal ${MAX_OVERTIME_NOTE_LENGTH} karakter`,
        );
    }
    return trimmed || null;
}

/** Tanggal harus berada dalam rentang sumber pengajuan, relatif ke `today` (WIB). */
export function assertWorkDateInWindow(
    workDate: string,
    source: OvertimeRequestSource,
    today: string,
): void {
    if (!isCalendarDate(workDate)) {
        throw new BusinessRuleError('Tanggal lembur tidak valid');
    }
    const { daysBack, daysAhead } = OVERTIME_DATE_WINDOW[source];
    if (workDate < shiftDate(today, -daysBack)) {
        throw new BusinessRuleError(
            daysBack === 1
                ? 'Lembur hanya bisa diajukan mulai dari kemarin'
                : `Lembur lebih dari ${daysBack} hari yang lalu tidak bisa diubah`,
        );
    }
    if (workDate > shiftDate(today, daysAhead)) {
        throw new BusinessRuleError(
            `Lembur hanya bisa diajukan maksimal ${daysAhead} hari ke depan`,
        );
    }
}

export interface ValidOvertimeInput {
    workDate: Date;
    hours: number;
    reason: string | null;
}

export function validateOvertimeInput(
    input: OvertimeRequestInput,
    source: OvertimeRequestSource,
    today: string,
): ValidOvertimeInput {
    assertWorkDateInWindow(input.workDate, source, today);
    return {
        workDate: toUtcMidnight(input.workDate),
        hours: validateHours(input.hours),
        reason: normalizeOvertimeNote(input.note),
    };
}
