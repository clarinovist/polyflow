// @vitest-environment jsdom

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';

const mocks = vi.hoisted(() => ({
    selfServiceClockIn: vi.fn(),
    selfServiceClockOut: vi.fn(),
    getMyTodayAttendance: vi.fn(),
    getMyGeofenceInfo: vi.fn(),
    useSelfieFaceReading: vi.fn(),
    attachVideo: vi.fn(),
    captureFace: vi.fn(),
    consumeFace: vi.fn(),
    clearFace: vi.fn(),
    sampleBestPosition: vi.fn(),
}));

vi.mock('@/actions/employee/attendance', () => ({
    selfServiceClockIn: (...a: unknown[]) => mocks.selfServiceClockIn(...a),
    selfServiceClockOut: (...a: unknown[]) => mocks.selfServiceClockOut(...a),
    getMyTodayAttendance: () => mocks.getMyTodayAttendance(),
    getMyGeofenceInfo: () => mocks.getMyGeofenceInfo(),
}));
vi.mock('@/components/employee/useSelfieFaceReading', () => ({
    useSelfieFaceReading: (opts: unknown) => {
        mocks.useSelfieFaceReading(opts);
        return {
            attachVideo: mocks.attachVideo,
            captureFace: mocks.captureFace,
            consumeFace: mocks.consumeFace,
            clearFace: mocks.clearFace,
        };
    },
}));
vi.mock('@/components/hrd/LiveSelfieCapture', () => ({
    LiveSelfieCapture: ({
        onCapture,
        onVideoElement,
    }: {
        onCapture: (f: File | null) => void;
        onVideoElement?: (v: HTMLVideoElement | null) => void;
    }) => (
        <div>
            <button
                type="button"
                onClick={() => {
                    onVideoElement?.(document.createElement('video'));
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
    mocks.consumeFace.mockResolvedValue(undefined);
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
    render(<MyAttendanceClock faceVerifyEnabled />);
    fireEvent.click(await screen.findByText('ambil'));
    const masuk = await screen.findByRole('button', { name: /Masuk/ });
    await waitFor(() => expect((masuk as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(masuk);
}

describe('MyAttendanceClock face verification wiring', () => {
    it('passes the flag to the face hook (off by default)', async () => {
        const { unmount } = render(<MyAttendanceClock />);
        await screen.findByText('ambil');
        expect(mocks.useSelfieFaceReading).toHaveBeenLastCalledWith({
            enabled: false,
        });
        unmount();

        render(<MyAttendanceClock faceVerifyEnabled />);
        await screen.findByText('ambil');
        expect(mocks.useSelfieFaceReading).toHaveBeenLastCalledWith({
            enabled: true,
        });
    });

    it('analyses the frame when the selfie is taken and clears it on retake', async () => {
        render(<MyAttendanceClock faceVerifyEnabled />);

        fireEvent.click(await screen.findByText('ambil'));
        expect(mocks.captureFace).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByText('ulang'));
        expect(mocks.clearFace).toHaveBeenCalledTimes(1);
    });

    it('sends the face reading as the third argument of clock-in and clears it afterwards', async () => {
        const face = { embedding: [1, 0], quality: 0.9 };
        mocks.consumeFace.mockResolvedValue(face);

        await takeSelfieAndClockIn();

        await waitFor(() =>
            expect(mocks.selfServiceClockIn).toHaveBeenCalledWith(
                PHOTO_URL,
                LOCATION,
                face,
            ),
        );
        await waitFor(() => expect(mocks.clearFace).toHaveBeenCalled());
    });

    it('still clocks in without a face when no reading is available', async () => {
        mocks.consumeFace.mockResolvedValue(undefined);

        await takeSelfieAndClockIn();

        await waitFor(() =>
            expect(mocks.selfServiceClockIn).toHaveBeenCalledWith(
                PHOTO_URL,
                LOCATION,
                undefined,
            ),
        );
    });
});
