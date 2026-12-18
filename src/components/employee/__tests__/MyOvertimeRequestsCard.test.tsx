// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
    OVERTIME_STATUS_BADGE,
    OVERTIME_STATUS_LABEL,
} from '@/components/hrd/overtime/overtime-labels';
import {
    MyOvertimeRequestsCard,
    type MyOvertimeRequestRow,
} from '../MyOvertimeRequestsCard';

afterEach(cleanup);

function request(
    overrides: Partial<MyOvertimeRequestRow> = {},
): MyOvertimeRequestRow {
    return {
        id: 'ot-1',
        workDate: '2026-07-15',
        hours: 2,
        reason: 'Bongkar muat',
        status: 'PENDING',
        reviewNotes: null,
        ...overrides,
    };
}

describe('MyOvertimeRequestsCard', () => {
    it('renders nothing when there are no requests', () => {
        const { container } = render(<MyOvertimeRequestsCard requests={[]} />);

        expect(container.firstChild).toBeNull();
    });

    it('says a pending request waits for HRD approval', () => {
        render(<MyOvertimeRequestsCard requests={[request()]} />);

        expect(screen.getByText('Menunggu persetujuan HRD')).toBeTruthy();
    });

    it('keeps the plain status labels for decided requests', () => {
        render(
            <MyOvertimeRequestsCard
                requests={[
                    request({ id: 'a', status: 'APPROVED' }),
                    request({ id: 'b', status: 'REJECTED' }),
                    request({ id: 'c', status: 'CANCELLED' }),
                ]}
            />,
        );

        expect(screen.getByText(OVERTIME_STATUS_LABEL.APPROVED)).toBeTruthy();
        expect(screen.getByText(OVERTIME_STATUS_LABEL.REJECTED)).toBeTruthy();
        expect(screen.getByText(OVERTIME_STATUS_LABEL.CANCELLED)).toBeTruthy();
    });

    it('uses the same badge colors as the HRD page', () => {
        render(
            <MyOvertimeRequestsCard
                requests={[request({ status: 'APPROVED' })]}
            />,
        );

        const badge = screen.getByText(OVERTIME_STATUS_LABEL.APPROVED);
        OVERTIME_STATUS_BADGE.APPROVED.split(' ').forEach((cls) =>
            expect(badge.className).toContain(cls),
        );
    });

    it('shows the review note only for rejected or cancelled requests', () => {
        render(
            <MyOvertimeRequestsCard
                requests={[
                    request({
                        id: 'a',
                        status: 'REJECTED',
                        reviewNotes: 'Tidak ada surat tugas',
                    }),
                    request({
                        id: 'b',
                        status: 'APPROVED',
                        reviewNotes: 'Catatan disetujui',
                    }),
                ]}
            />,
        );

        expect(screen.getByText(/Tidak ada surat tugas/)).toBeTruthy();
        expect(screen.queryByText(/Catatan disetujui/)).toBeNull();
    });
});
