'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
    getShiftRoster,
    previewShiftRoster,
    saveShiftRosterAction,
} from '@/actions/hrd/shift-roster';
import { StickySaveBar } from '@/components/shared/StickySaveBar';
import { UnsavedChangesDialog } from '@/components/shared/UnsavedChangesDialog';
import { Button } from '@/components/ui/button';
import { useUnsavedChanges } from '@/hooks/use-unsaved-changes';
import type {
    ShiftRoster,
    ShiftRosterPreview,
    ShiftRosterSaveResult,
} from '@/services/hrd/shift-roster-service';
import { ShiftRosterColumn } from './ShiftRosterColumn';
import { ShiftRosterImpactDialog } from './ShiftRosterImpactDialog';
import {
    ShiftRosterMoveBar,
    ShiftRosterPeriodBar,
    isPeriodReversed,
    type RosterColumnHead,
    type RosterPeriod,
} from './ShiftRosterToolbar';
import { formatPeriodRange, formatPeriodSummary } from './shift-roster-format';
import {
    assignmentKey,
    buildAssignment,
    countHiddenSelected,
    employeesInColumn,
    filterEmployees,
    moveEmployees,
    toGroups,
    toggleIds,
    type RosterAssignment,
    type RosterGroupInput,
} from './shift-roster-state';

interface ShiftRosterPlannerProps {
    /** Periode awal dihitung di server supaya tidak beda antara server dan browser. */
    initialFrom: string;
    initialTo: string;
    initialRoster: ShiftRoster;
    canEdit: boolean;
}

const UNASSIGNED_TITLE = 'Tanpa jadwal periode ini';
const DISCARD_PROMPT =
    'Perubahan jadwal periode ini belum disimpan. Ganti periode?';
const UNSAVED_TEXT = 'Ada perubahan yang belum disimpan';
const NOT_LOADED_TEXT =
    'Tekan Tampilkan dulu untuk memuat periode yang baru dipilih';
const REVERSED_TEXT = 'Perbaiki tanggal sampai dulu, lalu tekan Tampilkan';
const NO_CHANGE_TEXT = 'Belum ada perubahan untuk disimpan';
const READ_ONLY_TEXT =
    'Anda hanya bisa melihat jadwal. Perubahan dilakukan HRD.';

/** Yang dikirim ke server; dipakai bersama oleh pratinjau dan simpan supaya keduanya sama. */
interface SaveSnapshot {
    period: RosterPeriod;
    groups: RosterGroupInput[];
    submittedKey: string;
}

interface PendingConfirm {
    preview: ShiftRosterPreview;
    snapshot: SaveSnapshot;
}

function summarizeSave(result: ShiftRosterSaveResult): string {
    const removed = result.removedOtherPeriod;
    const parts: string[] = [];
    if (removed > 0) parts.push(`${removed} jadwal periode lain dihapus`);
    if (result.moved > 0) {
        const subject = removed > 0 ? '' : 'jadwal periode lain ';
        parts.push(`${result.moved} ${subject}dipersingkat`);
    }
    return parts.length > 0
        ? `Jadwal tersimpan. ${parts.join(', ')}.`
        : 'Jadwal tersimpan.';
}

/** Teks status di bar simpan: perubahan belum tersimpan atau alasan Simpan nonaktif. */
function describeSaveStatus(state: {
    canEdit: boolean;
    isChanged: boolean;
    isPeriodPending: boolean;
    isPeriodReversed: boolean;
}): string {
    if (!state.canEdit) return READ_ONLY_TEXT;
    if (state.isPeriodReversed) return REVERSED_TEXT;
    if (state.isPeriodPending) {
        const unsaved = state.isChanged ? `${UNSAVED_TEXT}. ` : '';
        return `${unsaved}${NOT_LOADED_TEXT}.`;
    }
    return state.isChanged ? UNSAVED_TEXT : NO_CHANGE_TEXT;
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
    const [pending, setPending] = useState<PendingConfirm | null>(null);
    const [isSaving, startSaving] = useTransition();
    const [isLoading, startLoading] = useTransition();

    const isBusy = isSaving || isLoading;
    const disabled = !canEdit || isBusy;
    const isChanged = assignmentKey(roster.employees, assignment) !== savedKey;
    const isPeriodPending =
        input.from !== loaded.from || input.to !== loaded.to;
    const guard = useUnsavedChanges(isChanged);

    const visible = useMemo(
        () => filterEmployees(roster.employees, query),
        [roster.employees, query],
    );
    const hiddenSelectedCount = useMemo(
        () => countHiddenSelected(selected, visible),
        [selected, visible],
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
    const loadedSummary = formatPeriodSummary(loaded.from, loaded.to);

    const toggleOne = useCallback(
        (employeeId: string) =>
            setSelected((prev) => toggleIds(prev, [employeeId])),
        [],
    );
    const toggleMany = useCallback(
        (ids: readonly string[]) => setSelected((prev) => toggleIds(prev, ids)),
        [],
    );
    const clearSelection = useCallback(() => setSelected(new Set()), []);

    const moveSelected = (targetShiftId: string | null) => {
        setAssignment((prev) => moveEmployees(prev, selected, targetShiftId));
        setSelected(new Set());
    };

    const loadPeriod = () => {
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

    const showPeriod = () => guard.request(loadPeriod, DISCARD_PROMPT);

    const persist = async (snapshot: SaveSnapshot) => {
        const res = await saveShiftRosterAction({
            ...snapshot.period,
            groups: snapshot.groups,
        });
        if (res.success) {
            setSavedKey(snapshot.submittedKey);
            toast.success(summarizeSave(res.data));
        } else {
            toast.error(res.error || 'Gagal menyimpan jadwal shift');
        }
    };

    /** Pratinjau dulu; tanpa dampak tersembunyi langsung simpan, selain itu minta konfirmasi. */
    const save = () => {
        const snapshot: SaveSnapshot = {
            period: loaded,
            groups: toGroups(roster.employees, roster.shifts, assignment),
            submittedKey: assignmentKey(roster.employees, assignment),
        };
        startSaving(async () => {
            const res = await previewShiftRoster({
                ...snapshot.period,
                groups: snapshot.groups,
            });
            if (!res.success) {
                toast.error(res.error || 'Gagal memeriksa jadwal shift');
                return;
            }
            if (res.data.impacts.length === 0) {
                await persist(snapshot);
                return;
            }
            setPending({ preview: res.data, snapshot });
        });
    };

    const confirmSave = () => {
        const confirmed = pending;
        setPending(null);
        if (!confirmed) return;
        startSaving(() => persist(confirmed.snapshot));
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
            {loadedSummary && (
                <p className="text-sm font-medium">
                    Jadwal yang ditampilkan: {loadedSummary}
                </p>
            )}
            <p className="text-xs text-muted-foreground">
                Jadwal periode menimpa shift tetap karyawan selama periode itu.
                Setelah periode habis, karyawan kembali ke shift tetapnya.
                Karyawan di kolom {UNASSIGNED_TITLE} memakai shift yang berlaku
                sekarang; asalnya tertulis di bawah nama.
            </p>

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
                        selectedCount={selected.size}
                        hiddenSelectedCount={hiddenSelectedCount}
                        onQueryChange={setQuery}
                        onClearSelection={clearSelection}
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

            <StickySaveBar
                status={describeSaveStatus({
                    canEdit,
                    isChanged,
                    isPeriodPending,
                    isPeriodReversed: isPeriodReversed(input),
                })}
                isHighlighted={canEdit && isChanged}
            >
                <Button
                    onClick={save}
                    disabled={
                        disabled ||
                        !isChanged ||
                        isPeriodPending ||
                        isPeriodReversed(input)
                    }
                >
                    {isSaving ? 'Menyimpan…' : 'Simpan jadwal'}
                </Button>
            </StickySaveBar>

            <ShiftRosterImpactDialog
                preview={pending?.preview ?? null}
                periodLabel={formatPeriodRange(loaded.from, loaded.to)}
                onCancel={() => setPending(null)}
                onConfirm={confirmSave}
            />
            <UnsavedChangesDialog
                prompt={guard.prompt}
                onCancel={guard.cancel}
                onConfirm={guard.confirm}
            />
        </div>
    );
}
