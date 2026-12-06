// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
    getSettings: vi.fn(),
    saveSettings: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/actions/admin/sales-visit-settings', () => ({
    getSalesVisitSettings: m.getSettings,
    saveSalesVisitSettings: m.saveSettings,
}));
vi.mock('sonner', () => ({
    toast: { success: m.toastSuccess, error: m.toastError },
}));

import { VisitGeofenceSettingsPanel } from '../VisitGeofenceSettings';

describe('VisitGeofenceSettingsPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        cleanup();
    });

    it('loads the stored mode and saves the edited radius', async () => {
        // Arrange
        m.getSettings.mockResolvedValue({
            success: true,
            data: { mode: 'observe', radiusMeters: 100, maxAccuracyMeters: 100 },
        });
        m.saveSettings.mockResolvedValue({ success: true, data: { success: true } });
        render(<VisitGeofenceSettingsPanel />);
        const mode = (await screen.findByLabelText('Mode geofence')) as HTMLSelectElement;
        expect(mode.value).toBe('observe');

        // Act
        fireEvent.change(screen.getByLabelText('Radius toko (meter)'), { target: { value: '150' } });
        fireEvent.click(screen.getByRole('button', { name: /Simpan/ }));

        // Assert
        await waitFor(() =>
            expect(m.saveSettings).toHaveBeenCalledWith({
                mode: 'observe',
                radiusMeters: 150,
                maxAccuracyMeters: 100,
            }),
        );
        await waitFor(() => expect(m.toastSuccess).toHaveBeenCalled());
    });

    it('shows the server error when saving is rejected', async () => {
        m.getSettings.mockResolvedValue({
            success: true,
            data: { mode: 'enforce', radiusMeters: 100, maxAccuracyMeters: 100 },
        });
        m.saveSettings.mockResolvedValue({ success: false, error: 'Radius harus lebih dari 0 m' });
        render(<VisitGeofenceSettingsPanel />);
        await screen.findByLabelText('Mode geofence');

        fireEvent.click(screen.getByRole('button', { name: /Simpan/ }));

        await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('Radius harus lebih dari 0 m'));
        expect(m.toastSuccess).not.toHaveBeenCalled();
    });

    it('renders nothing and reports the error when the user may not read the settings', async () => {
        m.getSettings.mockResolvedValue({
            success: false,
            error: 'Hanya admin yang dapat mengubah pengaturan kunjungan sales.',
            code: 'AUTHORIZATION_ERROR',
        });

        const { container } = render(<VisitGeofenceSettingsPanel />);

        await waitFor(() =>
            expect(m.toastError).toHaveBeenCalledWith(
                'Hanya admin yang dapat mengubah pengaturan kunjungan sales.',
            ),
        );
        expect(container.textContent).toBe('');
    });
});
