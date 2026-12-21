// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import React from 'react';
import { AttendanceRowBadges } from '../AttendanceRowBadges';

const flags = {
    isLate: false,
    isOutsideRadius: false,
    hasValidSelfie: true,
};

describe('AttendanceRowBadges', () => {
    it('renders nothing for a clean present record', () => {
        const { container } = render(
            <AttendanceRowBadges record={{ status: 'PRESENT', ...flags }} />,
        );

        expect(container.textContent).toBe('');
    });

    it('shows Terlambat, Di luar radius and Tanpa selfie for flagged present records', () => {
        render(
            <AttendanceRowBadges
                record={{
                    status: 'PRESENT',
                    isLate: true,
                    isOutsideRadius: true,
                    hasValidSelfie: false,
                }}
            />,
        );

        expect(screen.getByText('Terlambat')).toBeTruthy();
        expect(screen.getByText('Di luar radius')).toBeTruthy();
        expect(screen.getByText('Tanpa selfie')).toBeTruthy();
    });

    it('labels absent and on-leave records in Indonesian', () => {
        const { rerender } = render(
            <AttendanceRowBadges record={{ status: 'ABSENT', ...flags }} />,
        );
        expect(screen.getByText('Alfa')).toBeTruthy();

        rerender(
            <AttendanceRowBadges record={{ status: 'ON_LEAVE', ...flags }} />,
        );
        expect(screen.getByText('Izin')).toBeTruthy();
        expect(document.body.textContent).not.toMatch(/ABSENT|ON_LEAVE/);
    });

    it('does not flag a missing selfie on non-present records', () => {
        render(
            <AttendanceRowBadges
                record={{ status: 'ABSENT', ...flags, hasValidSelfie: false }}
            />,
        );

        expect(screen.queryByText('Tanpa selfie')).toBeNull();
    });

    it('shows the three face badges for a flagged present record', () => {
        render(
            <AttendanceRowBadges
                record={{
                    status: 'PRESENT',
                    ...flags,
                    faceMismatch: true,
                    faceUnreadable: true,
                    faceNotChecked: true,
                }}
            />,
        );

        expect(screen.getByText('Wajah tidak cocok')).toBeTruthy();
        expect(screen.getByText('Wajah tidak terbaca')).toBeTruthy();
        expect(screen.getByText('Wajah tidak diperiksa')).toBeTruthy();
    });

    it.each([
        ['faceMismatch', 'Wajah tidak cocok'],
        ['faceUnreadable', 'Wajah tidak terbaca'],
        ['faceNotChecked', 'Wajah tidak diperiksa'],
    ])('shows only the badge for %s', (flag, label) => {
        render(
            <AttendanceRowBadges
                record={{ status: 'PRESENT', ...flags, [flag]: true }}
            />,
        );

        expect(screen.getByText(label)).toBeTruthy();
        expect(screen.getAllByText(/^Wajah tidak/)).toHaveLength(1);
    });

    it('shows no face badge when the flags are false or absent', () => {
        const { container } = render(
            <AttendanceRowBadges
                record={{ status: 'PRESENT', ...flags, faceMismatch: false }}
            />,
        );

        expect(container.textContent).toBe('');
    });

    it('does not show face badges on non-present records', () => {
        render(
            <AttendanceRowBadges
                record={{ status: 'ABSENT', ...flags, faceMismatch: true }}
            />,
        );

        expect(screen.queryByText('Wajah tidak cocok')).toBeNull();
    });

    it('tolerates records without derived fields', () => {
        const { container } = render(
            <AttendanceRowBadges record={{ status: 'PRESENT' }} />,
        );

        expect(container.textContent).toBe('');
    });
});
