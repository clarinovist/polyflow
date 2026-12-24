/** Bentuk isian dialog Tambah Kehadiran dan turunannya (murni, tanpa React). */

import {
    REASON_MIN_LENGTH,
    resolveEntryTimes,
} from '@/services/hrd/attendance-entry-rules';
import type { AttendanceEntryOption } from '@/services/hrd/attendance-entry-service';
import {
    formatHours,
    isCalendarDate,
} from '@/services/hrd/overtime-request-rules';
import {
    shiftStartAt,
    todayWibDateString,
    wibDateStringFrom,
} from '@/services/hrd/shift-window';
import type { NoRecordEmployee } from '@/services/hrd/attendance-roster-service';
import { isFutureWorkDate } from './attendance-recap-helpers';
import type { WorkShift } from './attendance-recap-types';

const MS_PER_HOUR = 3_600_000;

export interface AddAttendanceRequest {
    /** Hari kerja `YYYY-MM-DD`. */
    workDate: string;
    employee: AttendanceEntryOption | null;
}

export interface AddAttendanceForm extends AddAttendanceRequest {
    shiftId: string;
    clockIn: string;
    clockOut: string;
    reason: string;
}

export function buildAddRequest(
    currentDate: string,
    employee: NoRecordEmployee | null,
): AddAttendanceRequest {
    return {
        workDate: isFutureWorkDate(currentDate)
            ? todayWibDateString()
            : currentDate,
        employee: employee && {
            employeeId: employee.employeeId,
            name: employee.name,
            code: employee.code,
            assignedShiftId: employee.assignedShift?.id ?? null,
        },
    };
}

export function activeShifts(shifts: WorkShift[]): WorkShift[] {
    return shifts.filter(
        (s) => s.status === undefined || s.status === 'ACTIVE',
    );
}

/** Shift terpilih beserta jam bawaannya; shift tak dikenal = kosong. */
export function shiftFields(shifts: WorkShift[], shiftId: string | null) {
    const shift = activeShifts(shifts).find((s) => s.id === shiftId);
    return {
        shiftId: shift?.id ?? '',
        clockIn: shift?.startTime ?? '',
        clockOut: shift?.endTime ?? '',
    };
}

export function initialForm(
    request: AddAttendanceRequest,
    shifts: WorkShift[],
): AddAttendanceForm {
    return {
        ...request,
        ...shiftFields(shifts, request.employee?.assignedShiftId ?? null),
        reason: '',
    };
}

export function isFormComplete(form: AddAttendanceForm): boolean {
    return Boolean(
        form.employee &&
        form.workDate &&
        form.shiftId &&
        form.clockIn &&
        form.clockOut &&
        form.reason.trim().length >= REASON_MIN_LENGTH,
    );
}

/** Lama dari jam masuk ke jam pulang; null bila isian belum bisa dihitung. */
export function describeDuration(
    form: AddAttendanceForm,
    shifts: WorkShift[],
): string | null {
    const shift = shifts.find((s) => s.id === form.shiftId);
    const { workDate, clockIn, clockOut } = form;
    if (!shift || !clockIn || !clockOut || clockIn === clockOut) return null;
    if (!isCalendarDate(workDate)) return null;
    // Jam shift yang tidak berformat HH:MM tidak boleh menjatuhkan tampilan.
    if (!shiftStartAt(workDate, clockIn) || !shiftStartAt(workDate, clockOut)) {
        return null;
    }
    const times = resolveEntryTimes({ workDate, clockIn, clockOut }, shift);
    const hours =
        (times.clockOutAt.getTime() - times.clockInAt.getTime()) / MS_PER_HOUR;
    const isNextDay = wibDateStringFrom(times.clockOutAt) > workDate;
    return `Lama di tempat kerja: ${formatHours(hours)}${isNextDay ? ' (pulang hari berikutnya)' : ''}`;
}
