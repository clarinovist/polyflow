// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ list: vi.fn(), auth: vi.fn() }));

vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/actions/hrd/face-enrollment', () => ({
    listFaceEnrollmentAction: mocks.list,
    deleteHrdFacePhotoAction: vi.fn(),
}));
vi.mock('@/actions/hrd/face-reference-backfill', () => ({
    runFaceBackfillChunkAction: vi.fn(),
}));
vi.mock('@/components/ui/page-header', () => ({
    PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

import FaceReferencePage from '../page';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ user: { role: 'HRD' } });
});
afterEach(cleanup);

describe('FaceReferencePage', () => {
    it('lists employees above the selfie backfill card', async () => {
        mocks.list.mockResolvedValue({
            success: true,
            data: [{ id: 'a', name: 'Contoh Satu', code: 'EMP-a', selfieReferenceCount: 0, hrdPhotos: [] }],
        });

        render(await FaceReferencePage());

        const list = screen.getByText('Contoh Satu');
        const backfill = screen.getByRole('button', { name: /Bangun data wajah/ });
        expect(list.compareDocumentPosition(backfill) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows a load failure as an error and keeps the backfill card', async () => {
        mocks.list.mockResolvedValue({ success: false, error: 'Terjadi kesalahan' });

        render(await FaceReferencePage());

        expect(screen.getByRole('alert').textContent).toContain('Terjadi kesalahan');
        expect(screen.queryByText(/Belum ada karyawan aktif/)).toBeNull();
        expect(screen.getByRole('button', { name: /Bangun data wajah/ })).toBeTruthy();
    });
});
