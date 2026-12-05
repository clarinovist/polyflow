// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/hrd/dashboard/HrdAttendanceOverview', () => ({
    HrdAttendanceOverview: ({ showRecapLink }: { showRecapLink?: boolean }) => (
        <div data-testid="attendance-overview" data-recap-link={String(showRecapLink)} />
    ),
}));

import { ExecutiveAttendanceSection } from '../ExecutiveAttendanceSection';

describe('ExecutiveAttendanceSection', () => {
    it('renders the team attendance overview without the recap link when visible', () => {
        render(<ExecutiveAttendanceSection isVisible />);

        expect(screen.getByRole('heading', { name: 'Kehadiran Tim' })).toBeDefined();
        expect(screen.getByRole('region', { name: 'Kehadiran tim' })).toBeDefined();
        expect(screen.getByTestId('attendance-overview').getAttribute('data-recap-link')).toBe('false');
    });

    it('renders nothing when not visible', () => {
        const { container } = render(<ExecutiveAttendanceSection isVisible={false} />);

        expect(container.innerHTML).toBe('');
        expect(screen.queryByText('Kehadiran Tim')).toBeNull();
    });
});
