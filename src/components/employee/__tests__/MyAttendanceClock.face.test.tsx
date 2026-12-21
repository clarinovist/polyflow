// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const mocks = vi.hoisted(() => ({
    selfServiceClockIn: vi.fn(),
    selfServiceClockOut: vi.fn(),
    getMyTodayAttendance: vi.fn(),
    getMyGeofenceInfo: vi.fn(),
    sampleBestPosition: vi.fn(),
    createFaceEngine: vi.fn(),
}));

vi.mock('@/actions/employee/attendance', () => ({
    selfServiceClockIn: (...a: unknown[]) => mocks.selfServiceClockIn(...a),
    selfServiceClockOut: (...a: unknown[]) => mocks.selfServiceClockOut(...a),
    getMyTodayAttendance: () => mocks.getMyTodayAttendance(),
    getMyGeofenceInfo: () => mocks.getMyGeofenceInfo(),
}));
vi.mock('@/lib/face/browser/face-engine', () => ({
    createFaceEngine: (...a: unknown[]) => mocks.createFaceEngine(...a),
}));
vi.mock('@/components/hrd/LiveSelfieCapture', () => ({
    LiveSelfieCapture: ({
        onCapture,
    }: {
        onCapture: (f: File | null) => void;
    }) => (
        <div>
            <button
                type="button"
                onClick={() => {
                    onCapture(new File(['x'], 'selfie.jpg', { type: 'image/jpeg' }));
                }}
            >
                ambil
            </button>
            <button type="button" onClick={() => onCapture(null)}>
                ulang
            </button>
        </div>
    ),
}));
vi.mock('@/lib/utils/geolocation-sampler', () => ({
    DEFAULT_TARGET_ACCURACY_METERS: 30,
    DEFAULT_SAMPLE_TIMEOUT_MS: 1000,
    sampleBestPosition: () => mocks.sampleBestPosition(),
}));
vi.mock('@/components/shared/LocationMapPreview', () => ({
    LocationMapPreview: () => null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MyAttendanceClock } from '../MyAttendanceClock';

const LOCATION = { latitude: -6.1, longitude: 106.8, accuracy: 10 };
const PHOTO_URL = '/api/images/t/attendance/emp/in.jpg';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMyTodayAttendance.mockResolvedValue({
        success: true,
        data: { status: 'NOT_CLOCKED_IN', record: null, shiftName: 'Pagi' },
    });
    mocks.getMyGeofenceInfo.mockResolvedValue({
        success: true,
        data: { selfServiceEnabled: true, geofence: null, configInvalid: false },
    });
    vi.stubGlobal('navigator', { ...navigator, geolocation: {} });
    mocks.sampleBestPosition.mockResolvedValue({ sample: LOCATION });
    mocks.selfServiceClockIn.mockResolvedValue({ success: true });
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify({ publicUrl: PHOTO_URL }),
        }),
    );
});

async function takeSelfieAndClockIn() {
    render(<MyAttendanceClock />);
    fireEvent.click(await screen.findByText('ambil'));
    const masuk = await screen.findByRole('button', { name: /Masuk/ });
    await waitFor(() => expect((masuk as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(masuk);
}

describe('MyAttendanceClock face check (server-side)', () => {
    it('sends only the photo URL and location on clock-in: no face argument', async () => {
        await takeSelfieAndClockIn();

        await waitFor(() => expect(mocks.selfServiceClockIn).toHaveBeenCalled());
        expect(mocks.selfServiceClockIn.mock.calls[0]).toEqual([PHOTO_URL, LOCATION]);
    });

    it('never loads the browser face model', async () => {
        await takeSelfieAndClockIn();

        await waitFor(() => expect(mocks.selfServiceClockIn).toHaveBeenCalled());
        expect(mocks.createFaceEngine).not.toHaveBeenCalled();
    });

    it('lets the employee retake the selfie without any face bookkeeping', async () => {
        render(<MyAttendanceClock />);

        fireEvent.click(await screen.findByText('ambil'));
        fireEvent.click(screen.getByText('ulang'));

        const masuk = await screen.findByRole('button', { name: /Masuk/ });
        expect((masuk as HTMLButtonElement).disabled).toBe(true);
    });
});
