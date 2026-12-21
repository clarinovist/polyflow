/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceSettingsPanel } from '../AttendanceSettings';
import {
    getAttendanceSettings,
    saveAttendanceSettings,
} from '@/actions/admin/attendance-settings';

vi.mock('@/actions/admin/attendance-settings', () => ({
    getAttendanceSettings: vi.fn(),
    saveAttendanceSettings: vi.fn(),
}));
vi.mock('@/components/shared/LocationMapPreview', () => ({
    LocationMapPreview: () => null,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const stored = {
    selfServiceEnabled: true,
    faceSuggestEnabled: false,
    faceVerifySelfServiceEnabled: false,
    geofenceMode: 'enforce' as const,
    kioskGeofenceMode: 'inherit' as const,
    latitude: '-6.2',
    longitude: '106.8',
    radiusMeters: '100',
    maxAccuracyMeters: '50',
    lateGraceMinutes: '0',
};

describe('AttendanceSettingsPanel kiosk geofence mode', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getAttendanceSettings).mockResolvedValue({
            success: true,
            data: stored,
        } as never);
        vi.mocked(saveAttendanceSettings).mockResolvedValue({
            success: true,
        } as never);
    });
    afterEach(cleanup);

    async function kioskGroup() {
        render(<AttendanceSettingsPanel />);
        return within(
            await screen.findByRole('group', { name: 'Lokasi di kiosk' }),
        );
    }

    const isPressed = (element: HTMLElement) =>
        element.getAttribute('aria-pressed') === 'true';

    it('shows the stored choice', async () => {
        const group = await kioskGroup();

        expect(
            isPressed(
                group.getByRole('button', { name: 'Ikuti pengaturan utama' }),
            ),
        ).toBe(true);
    });

    it('saves the chosen kiosk mode without touching the main mode', async () => {
        const group = await kioskGroup();

        fireEvent.click(group.getByRole('button', { name: 'Observasi' }));
        fireEvent.click(
            screen.getByRole('button', { name: /Simpan Pengaturan/ }),
        );

        await vi.waitFor(() =>
            expect(saveAttendanceSettings).toHaveBeenCalledWith({
                ...stored,
                kioskGeofenceMode: 'observe',
            }),
        );
    });
});
