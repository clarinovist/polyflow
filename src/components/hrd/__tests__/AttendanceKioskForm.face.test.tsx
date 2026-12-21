// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const mocks = vi.hoisted(() => ({
    kioskClockIn: vi.fn(),
    uploadSelfie: vi.fn(),
    sampleBestPosition: vi.fn(),
    useFace: vi.fn(),
    attachVideo: vi.fn(),
    captureFaceInput: vi.fn(),
    consumeFaceInput: vi.fn(),
    clearFaceInput: vi.fn(),
}));

vi.mock('@/actions/admin/attendance', () => ({
    kioskClockIn: (...args: unknown[]) => mocks.kioskClockIn(...args),
    kioskClockOut: vi.fn(),
}));
vi.mock('@/actions/admin/kiosk-leave', () => ({ kioskRequestLeave: vi.fn() }));
vi.mock('../attendance-selfie-upload', () => ({
    uploadSelfieWithRetry: (...args: unknown[]) => mocks.uploadSelfie(...args),
}));
vi.mock('@/lib/utils/geolocation-sampler', () => ({
    sampleBestPosition: (...args: unknown[]) =>
        mocks.sampleBestPosition(...args),
    DEFAULT_TARGET_ACCURACY_METERS: 30,
    DEFAULT_SAMPLE_TIMEOUT_MS: 8000,
}));
vi.mock('../useKioskFaceSuggestions', () => ({
    useKioskFaceSuggestions: (options: unknown) => mocks.useFace(options),
}));
vi.mock('../EmployeeNameSearch', () => ({
    EmployeeNameSearch: ({ employees, selected, onSelect }: any) =>
        selected ? (
            <span data-testid="selected-name">{selected.name}</span>
        ) : (
            <button
                data-testid="pick-employee"
                onClick={() => onSelect(employees[0])}
            >
                Pilih Karyawan
            </button>
        ),
}));
vi.mock('../LiveSelfieCapture', () => ({
    LiveSelfieCapture: ({ onCapture }: any) => (
        <button
            data-testid="capture-selfie"
            onClick={() =>
                onCapture(new File(['x'], 'selfie.jpg', { type: 'image/jpeg' }))
            }
        >
            Ambil Selfie
        </button>
    ),
}));

import { AttendanceKioskForm } from '../AttendanceKioskForm';

const EMPLOYEES = [
    { id: 'emp-1', name: 'Budi', code: 'EMP-001' },
    { id: 'emp-2', name: 'Sari', code: 'EMP-002' },
];
const FACE_INPUT = {
    embedding: [1],
    quality: 0.97,
    suggestedEmployeeId: 'emp-2',
    suggestedScore: 0.7,
};

function armHook(suggestions: Array<{ employeeId: string }>) {
    mocks.useFace.mockReturnValue({
        suggestions: suggestions.map((s) => ({
            ...s,
            name: 'x',
            code: 'x',
            score: 0.7,
        })),
        attachVideo: mocks.attachVideo,
        captureFaceInput: mocks.captureFaceInput,
        consumeFaceInput: mocks.consumeFaceInput,
        clearFaceInput: mocks.clearFaceInput,
    });
}

describe('AttendanceKioskForm saran wajah', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.sampleBestPosition.mockResolvedValue({
            sample: { latitude: -6.1, longitude: 106.1, accuracy: 12 },
        });
        mocks.uploadSelfie.mockResolvedValue({ url: '/selfie.jpg' });
        mocks.consumeFaceInput.mockResolvedValue({
            input: FACE_INPUT,
            outcome: 'captured',
            durationMs: 640,
        });
        mocks.kioskClockIn.mockResolvedValue({
            success: true,
            data: {
                employeeName: 'Sari',
                shiftName: 'Shift 1',
                isOvertimeShift: false,
            },
        });
        armHook([{ employeeId: 'emp-2' }]);
    });

    it('turns the hook on only when the flag is passed', () => {
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        expect(mocks.useFace).toHaveBeenCalledWith({
            enabled: true,
            isPaused: false,
        });
    });

    it('shows the suggested employees as big buttons above the name search', () => {
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        const region = screen.getByRole('region', {
            name: 'Saran nama dari wajah',
        });
        expect(region.textContent).toContain('Sari');
        expect(region.textContent).toContain('EMP-002');
        expect(
            region.compareDocumentPosition(screen.getByTestId('pick-employee')) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
    });

    it('ignores candidates that are not in the active employee list', () => {
        armHook([{ employeeId: 'ghost' }]);
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        expect(screen.queryByRole('region', { name: 'Saran nama dari wajah' })).toBeNull();
    });

    it('selects the tapped candidate, focuses the PIN and pauses analysis', async () => {
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Sari/ }));

        expect((await screen.findByTestId('selected-name')).textContent).toBe('Sari');
        await waitFor(() =>
            expect(document.activeElement?.id).toBe('attendance-pin'),
        );
        expect(mocks.useFace).toHaveBeenLastCalledWith({
            enabled: true,
            isPaused: true,
        });
        expect(screen.queryByRole('region', { name: 'Saran nama dari wajah' })).toBeNull();
    });

    it('asks the hook for a face at selfie time and sends it as the sixth argument, diagnostics as the seventh', async () => {
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: /Sari/ }));
        fireEvent.change(await screen.findByPlaceholderText('••••'), {
            target: { value: '1234' },
        });
        fireEvent.click(screen.getByTestId('capture-selfie'));
        expect(mocks.captureFaceInput).toHaveBeenCalledTimes(1);

        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: /^MASUK$/i }).hasAttribute('disabled'),
            ).toBe(false),
        );
        fireEvent.click(screen.getByRole('button', { name: /^MASUK$/i }));

        await waitFor(() => expect(mocks.kioskClockIn).toHaveBeenCalled());
        const args = mocks.kioskClockIn.mock.calls[0];
        expect(args).toHaveLength(7);
        expect(args[0]).toBe('EMP-002');
        expect(args[5]).toEqual(FACE_INPUT);
        expect(args[6]).toEqual({ outcome: 'captured', durationMs: 640 });
    });

    it('clocks in without face input but still reports why none was captured', async () => {
        mocks.consumeFaceInput.mockResolvedValue({ outcome: 'timeout' });
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        fireEvent.click(screen.getByTestId('pick-employee'));
        fireEvent.change(await screen.findByPlaceholderText('••••'), {
            target: { value: '1234' },
        });
        fireEvent.click(screen.getByTestId('capture-selfie'));
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: /^MASUK$/i }).hasAttribute('disabled'),
            ).toBe(false),
        );
        fireEvent.click(screen.getByRole('button', { name: /^MASUK$/i }));

        await waitFor(() => expect(mocks.kioskClockIn).toHaveBeenCalled());
        const args = mocks.kioskClockIn.mock.calls[0];
        expect(args[5]).toBeUndefined();
        expect(args[6]).toEqual({ outcome: 'timeout', durationMs: undefined });
    });

    it('sends no diagnostics when face capture was never requested', async () => {
        mocks.consumeFaceInput.mockResolvedValue({ outcome: 'not_requested' });
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        fireEvent.click(screen.getByTestId('pick-employee'));
        fireEvent.change(await screen.findByPlaceholderText('••••'), {
            target: { value: '1234' },
        });
        fireEvent.click(screen.getByTestId('capture-selfie'));
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: /^MASUK$/i }).hasAttribute('disabled'),
            ).toBe(false),
        );
        fireEvent.click(screen.getByRole('button', { name: /^MASUK$/i }));

        await waitFor(() => expect(mocks.kioskClockIn).toHaveBeenCalled());
        const args = mocks.kioskClockIn.mock.calls[0];
        expect(args[5]).toBeUndefined();
        expect(args[6]).toBeUndefined();
    });

    it('drops the captured face after a successful clock-in', async () => {
        render(
            <AttendanceKioskForm
                employees={EMPLOYEES}
                geofenceMode="off"
                faceSuggestEnabled
            />,
        );
        fireEvent.click(screen.getByTestId('pick-employee'));
        fireEvent.change(await screen.findByPlaceholderText('••••'), {
            target: { value: '1234' },
        });
        fireEvent.click(screen.getByTestId('capture-selfie'));
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: /^MASUK$/i }).hasAttribute('disabled'),
            ).toBe(false),
        );
        mocks.clearFaceInput.mockClear();
        fireEvent.click(screen.getByRole('button', { name: /^MASUK$/i }));

        await waitFor(() => expect(mocks.clearFaceInput).toHaveBeenCalled());
    });
});
