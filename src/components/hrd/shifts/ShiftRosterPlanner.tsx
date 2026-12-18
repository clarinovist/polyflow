'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
    getShiftRoster,
    saveShiftRosterAction,
} from '@/actions/hrd/shift-roster';
import { Button } from '@/components/ui/button';
import type {
    ShiftRoster,
    ShiftRosterSaveResult,
} from '@/services/hrd/shift-roster-service';
import { ShiftRosterColumn } from './ShiftRosterColumn';
import {
    ShiftRosterMoveBar,
    ShiftRosterPeriodBar,
    type RosterColumnHead,
    type RosterPeriod,
} from './ShiftRosterToolbar';
import {
    assignmentKey,
    buildAssignment,
    employeesInColumn,
    filterEmployees,
    moveEmployees,
    toGroups,
    toggleIds,
    type RosterAssignment,
} from './shift-roster-state';

interface ShiftRosterPlannerProps {
    /** Periode awal dihitung di server supaya tidak beda antara server dan browser. */
    initialFrom: string;
    initialTo: string;
    initialRoster: ShiftRoster;
    canEdit: boolean;
}

const UNASSIGNED_TITLE = 'Belum diatur';
const DISCARD_PROMPT =
    'Ada perubahan yang belum disimpan. Ganti periode dan buang perubahan itu?';

function summarizeSave(result: ShiftRosterSaveResult): string {
    const parts = [`Jadwal shift disimpan: ${result.total} karyawan terjadwal`];
    if (result.removed > 0) {
        parts.push(`${result.removed} baris lama dihapus`);
    }
    if (result.moved > 0) parts.push(`${result.moved} baris lama digeser`);
    return parts.join(', ');
}

export function ShiftRosterPlanner({
    initialFrom,
    initialTo,
    initialRoster,
    canEdit,
}: ShiftRosterPlannerProps) {
    const [roster, setRoster] = useState(initialRoster);
    const [assignment, setAssignment] = useState<RosterAssignment>(() =>
        buildAssignment(initialRoster.employees),
    );
    const [savedKey, setSavedKey] = useState(() =>
        assignmentKey(
            initialRoster.employees,
            buildAssignment(initialRoster.employees),
        ),
    );
    const [loaded, setLoaded] = useState<RosterPeriod>({
        from: initialFrom,
        to: initialTo,
    });
    const [input, setInput] = useState<RosterPeriod>(loaded);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [query, setQuery] = useState('');
    const [isSaving, startSaving] = useTransition();
    const [isLoading, startLoading] = useTransition();

    const isBusy = isSaving || isLoading;
    const disabled = !canEdit || isBusy;
    const isChanged = assignmentKey(roster.employees, assignment) !== savedKey;
    const isPeriodPending =
        input.from !== loaded.from || input.to !== loaded.to;

    const visible = useMemo(
        () => filterEmployees(roster.employees, query),
        [roster.employees, query],
    );
    const columns = useMemo<RosterColumnHead[]>(
        () => [
            { shiftId: null, title: UNASSIGNED_TITLE },
            ...roster.shifts.map((s) => ({
                shiftId: s.id,
                title: s.name,
                subtitle: `${s.startTime}–${s.endTime}`,
            })),
        ],
        [roster.shifts],
    );

    const toggleOne = useCallback(
        (employeeId: string) =>
            setSelected((prev) => toggleIds(prev, [employeeId])),
        [],
    );
    const toggleMany = useCallback(
        (ids: readonly string[]) => setSelected((prev) => toggleIds(prev, ids)),
        [],
    );

    const moveSelected = (targetShiftId: string | null) => {
        setAssignment((prev) => moveEmployees(prev, selected, targetShiftId));
        setSelected(new Set());
    };

    const showPeriod = () => {
        if (isChanged && !window.confirm(DISCARD_PROMPT)) return;
        const requested = input;
        startLoading(async () => {
            const res = await getShiftRoster(requested.from, requested.to);
            if (!res.success) {
                toast.error(res.error || 'Gagal memuat jadwal shift');
                return;
            }
            const next: ShiftRoster = {
                shifts: res.data.shifts,
                employees: res.data.employees,
            };
            const nextAssignment = buildAssignment(next.employees);
            setRoster(next);
            setAssignment(nextAssignment);
            setSavedKey(assignmentKey(next.employees, nextAssignment));
            setLoaded(requested);
            setSelected(new Set());
        });
    };

    const save = () => {
        const period = loaded;
        const submittedKey = assignmentKey(roster.employees, assignment);
        const groups = toGroups(roster.employees, roster.shifts, assignment);
        startSaving(async () => {
            const res = await saveShiftRosterAction({ ...period, groups });
            if (res.success) {
                setSavedKey(submittedKey);
                toast.success(summarizeSave(res.data));
            } else {
                toast.error(res.error || 'Gagal menyimpan jadwal shift');
            }
        });
    };

    return (
        <div className="space-y-4">
            <ShiftRosterPeriodBar
                value={input}
                isBusy={isBusy}
                isLoading={isLoading}
                onChange={setInput}
                onShow={showPeriod}
            />
            <p className="text-xs text-muted-foreground">
                Jadwal periode menimpa shift tetap karyawan selama periode itu.
                Setelah periode habis, karyawan kembali ke shift tetapnya.
                Karyawan di kolom Belum diatur memakai shift tetapnya.
            </p>
            {isPeriodPending && (
                <p className="text-xs text-amber-700">
                    Tanggal sudah diubah. Tekan Tampilkan untuk memuat periode
                    ini sebelum menyimpan.
                </p>
            )}

            {roster.employees.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                    Belum ada karyawan aktif.
                </p>
            ) : (
                <>
                    <ShiftRosterMoveBar
                        query={query}
                        columns={columns}
                        isMoveDisabled={disabled || selected.size === 0}
                        onQueryChange={setQuery}
                        onMove={moveSelected}
                    />
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))] gap-4">
                        {columns.map((column) => (
                            <ShiftRosterColumn
                                key={column.shiftId ?? 'unassigned'}
                                title={column.title}
                                subtitle={column.subtitle}
                                totalCount={
                                    employeesInColumn(
                                        roster.employees,
                                        assignment,
                                        column.shiftId,
                                    ).length
                                }
                                visibleEmployees={employeesInColumn(
                                    visible,
                                    assignment,
                                    column.shiftId,
                                )}
                                selected={selected}
                                disabled={disabled}
                                showCurrentShift={column.shiftId === null}
                                onToggle={toggleOne}
                                onToggleAllVisible={toggleMany}
                            />
                        ))}
                    </div>
                </>
            )}

            <div className="flex flex-wrap items-center gap-3">
                <Button
                    onClick={save}
                    disabled={disabled || !isChanged || isPeriodPending}
                >
                    {isSaving ? 'Menyimpan…' : 'Simpan jadwal'}
                </Button>
                {isChanged && (
                    <span role="status" className="text-xs text-amber-700">
                        Ada perubahan yang belum disimpan
                    </span>
                )}
            </div>
        </div>
    );
}
